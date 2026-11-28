import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { Actor, log } from 'apify';

import { explainAccess, withoutEmpty } from './dataset.js';
import { loadModel } from './esrgan.js';
import { requestWithRetry } from './http.js';
import { MAX_TARGET_MEGAPIXELS, billableMegapixels, pickImageUrl, planUpscale } from './plan.js';
import { upscaleImage } from './upscale.js';

const EVENT = 'input-megapixel';
const SUPPORTED_INPUT = new Set(['jpg', 'png', 'webp', 'gif', 'tiff', 'avif', 'heif']);
const MIME = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
const MODEL_PATH = fileURLToPath(new URL('../model/realesr-general-x4v3.onnx', import.meta.url));
// A picture shipped with the Actor, so the example input never depends on another website.
const SAMPLE = 'sample';
const SAMPLE_PATH = fileURLToPath(new URL('../assets/sample.jpg', import.meta.url));

await Actor.init();

try {
    const input = (await Actor.getInput()) || {};
    const {
        imageUrls = [],
        datasetId: datasetIdInput,
        urlField,
        payload,
        targetMegapixels: targetInput = 4,
        outputFormat = 'jpg',
        skipIfLargeEnough = true,
        maxImages = 0,
    } = input;
    const targetMegapixels = Math.min(Math.max(1, Number(targetInput) || 4), MAX_TARGET_MEGAPIXELS);
    if (!['jpg', 'png', 'webp'].includes(outputFormat)) throw new Error(`"outputFormat" must be jpg, png or webp, got "${outputFormat}".`);
    const localTest = !Actor.isAtHome() && process.env.UPSCALER_TEST_ALLOW_PRIVATE === '1';

    // ---- Collect image URLs ---------------------------------------------------
    const urls = [];
    for (const u of imageUrls) {
        const v = typeof u === 'string' ? u : u?.url;
        if (v && v.trim()) urls.push(v.trim());
    }
    const datasetId = datasetIdInput || payload?.resource?.defaultDatasetId;
    if (datasetId) {
        let missing = 0;
        const dataset = await Actor.openDataset(datasetId);
        await dataset.forEach(async (item) => {
            const u = pickImageUrl(item, urlField);
            if (u) urls.push(u);
            else missing++;
        });
        if (missing) log.warning(`${missing} dataset item(s) had no image URL${urlField ? ` in "${urlField}"` : ''} and were skipped.`);
    }
    let jobs = [...new Set(urls)];
    if (maxImages > 0) jobs = jobs.slice(0, maxImages);
    if (jobs.length === 0) throw new Error('No images to upscale. Add image URLs in "Image URLs", or pick a dataset that contains image URLs.');

    // ---- Load the AI model, sized to the CPU this run has ---------------------
    // Apify gives one CPU core per 4 GB of memory.
    const memMb = Number(process.env.ACTOR_MEMORY_MBYTES) || 4096;
    const threads = Number(process.env.UPSCALER_THREADS) || Math.max(1, Math.floor(memMb / 4096));
    const session = await loadModel(MODEL_PATH, threads);
    log.info(`Upscaling ${jobs.length} image(s) to at least ${targetMegapixels} MP using ${threads} CPU core(s).`);

    // ---- Spending limit --------------------------------------------------------
    const cm = Actor.getChargingManager();
    const ppe = cm.getPricingInfo().isPayPerEvent;
    const canAfford = (count) => {
        if (!ppe) return true;
        const allowed = cm.calculateMaxEventChargeCountWithinLimit(EVENT);
        return !Number.isFinite(allowed) || allowed >= count;
    };

    const store = await Actor.openKeyValueStore();
    const stats = { upscaled: 0, skipped: 0, failed: 0, skippedLimit: 0, megapixelsBilled: 0 };
    const started = Date.now();

    // Apify can restart a run (for example when it moves it to another server) and you can resurrect
    // one. The code then starts again from the top, so remember finished images: they are neither
    // processed nor charged a second time.
    const progress = (await Actor.getValue('PROGRESS')) || {};
    const COUNTER = { upscaled: 'upscaled', skipped: 'skipped', failed: 'failed' };
    for (const url of jobs) {
        const done = progress[url];
        if (!done) continue;
        stats[COUNTER[done.status]]++;
        stats.megapixelsBilled += done.billed || 0;
    }
    const finished = stats.upscaled + stats.skipped + stats.failed;
    if (finished > 0) log.info(`Resuming: ${finished} image(s) were already finished and are skipped.`);
    const remember = async (url, status, billed = 0) => {
        progress[url] = { status, billed };
        try {
            await Actor.setValue('PROGRESS', progress);
        } catch (err) {
            log.warning(`Couldn't save progress: ${err.message}`);
        }
    };

    for (let n = 1; n <= jobs.length; n++) {
        const inputUrl = jobs[n - 1];
        if (progress[inputUrl]) continue;
        const record = { inputUrl, status: 'failed', targetMegapixels };
        try {
            const res = inputUrl.toLowerCase() === SAMPLE
                ? { ok: true, headers: {}, body: await readFile(SAMPLE_PATH) }
                : await requestWithRetry(inputUrl, { allowPrivate: localTest, timeoutMs: 60_000 });
            if (res.status === 429) throw new Error("The image's website is limiting requests (HTTP 429), even after retrying. Try again later, or host the image somewhere else.");
            if (!res.ok) throw new Error(`Couldn't download the image (HTTP ${res.status}).`);
            if (/text\/html/i.test(res.headers['content-type'] || '')) {
                throw new Error('The link returned a web page, not an image. Use the direct image link (right-click the image → "Copy image address").');
            }

            // Cheap pre-check so we never start work the user's limit can't pay for.
            const pre = await peekSize(res.body);
            if (!SUPPORTED_INPUT.has(pre.format)) throw new Error(`Unsupported image format "${pre.format}". Use JPG, PNG or WebP.`);
            const prePlan = planUpscale({ width: pre.width, height: pre.height, targetMegapixels, skipIfLargeEnough });
            if (prePlan.action === 'upscale' && !canAfford(billableMegapixels(pre.width, pre.height))) {
                Object.assign(record, { status: 'skipped-limit', inputWidth: pre.width, inputHeight: pre.height, message: 'Not processed: the run reached your maximum cost. Not charged.' });
                stats.skippedLimit++;
                await Actor.pushData(withoutEmpty(record));
                continue;
            }

            const t0 = Date.now();
            await Actor.setStatusMessage(`Image ${n}/${jobs.length}: upscaling...`);
            const r = await upscaleImage(session, res.body, { targetMegapixels, skipIfLargeEnough, outputFormat });
            Object.assign(record, { inputWidth: r.width, inputHeight: r.height, inputMegapixels: mp(r.width, r.height), inputFormat: r.format });

            if (r.skipped) {
                Object.assign(record, { status: 'skipped', message: `Already ${record.inputMegapixels} MP, which meets the ${targetMegapixels} MP target. Not charged.` });
                stats.skipped++;
            } else {
                const key = `upscaled-${String(n).padStart(4, '0')}.${outputFormat}`;
                await store.setValue(key, r.buffer, { contentType: MIME[outputFormat] });
                const billed = billableMegapixels(r.width, r.height);
                await Actor.charge({ eventName: EVENT, count: billed });
                // Saved straight after the charge, so a restart can't charge this image again.
                await remember(inputUrl, 'upscaled', billed);
                stats.megapixelsBilled += billed;
                stats.upscaled++;
                Object.assign(record, {
                    status: 'upscaled',
                    outputUrl: store.getPublicUrl(key),
                    outputKey: key,
                    outputWidth: r.outWidth,
                    outputHeight: r.outHeight,
                    outputMegapixels: mp(r.outWidth, r.outHeight),
                    outputFormat,
                    upscaleFactor: r.factor,
                    reachesTarget: r.reachesTarget,
                    billedMegapixels: billed,
                    seconds: Math.round((Date.now() - t0) / 100) / 10,
                });
                const notes = [];
                if (r.factor > 4) notes.push(`The AI enlarges 4x per side; the rest of this ${r.factor}x enlargement is an ordinary resize.`);
                if (!r.reachesTarget) notes.push(`The image is too small to reach ${targetMegapixels} MP within the maximum 10x enlargement.`);
                if (notes.length) record.message = notes.join(' ');
            }
        } catch (err) {
            record.status = 'failed';
            record.error = friendly(err);
            stats.failed++;
            log.warning(`Image ${n} failed: ${record.error}`);
        }
        await Actor.pushData(withoutEmpty(record));
        if (record.status !== 'upscaled') await remember(inputUrl, record.status);
        await Actor.setStatusMessage(`${stats.upscaled} upscaled, ${stats.skipped} already large enough, ${stats.failed} failed (${n}/${jobs.length})`);
    }

    const summary = { images: jobs.length, ...stats, targetMegapixels, outputFormat, cpuCores: threads, seconds: Math.round((Date.now() - started) / 1000) };
    await Actor.setValue('OUTPUT', summary);
    const msg = `Done: ${stats.upscaled} upscaled, ${stats.skipped} already large enough, ${stats.failed} failed${stats.skippedLimit ? `, ${stats.skippedLimit} not processed because of your cost limit` : ''}.`;
    log.info(msg);
    if (stats.upscaled === 0 && stats.skipped === 0 && stats.failed > 0) await Actor.fail(`${msg} See the dataset for each image's error.`);
    else await Actor.exit(msg);
} catch (caught) {
    const err = explainAccess(caught);
    log.error(err.message);
    await Actor.fail(err.message);
}

async function peekSize(buffer) {
    const sharp = (await import('sharp')).default;
    let meta;
    try {
        meta = await sharp(buffer).metadata();
    } catch {
        throw new Error('The file is not a readable image.');
    }
    let { width, height } = meta;
    if (meta.orientation && meta.orientation >= 5) [width, height] = [height, width];
    return { width, height, format: meta.format === 'jpeg' ? 'jpg' : meta.format };
}

function friendly(err) {
    const m = err.message || String(err);
    if (/pixel limit|limitInputPixels/i.test(m)) return 'The image is larger than 100 megapixels, which is too big to process.';
    if (/unsupported image format|Input buffer contains unsupported|corrupt header|bad seek|premature end/i.test(m)) return 'The file is not a readable image, or it is damaged.';
    return m;
}

function mp(w, h) {
    return Math.round((w * h) / 1e4) / 100;
}
