// Full pipeline for one image: decode, plan, one AI pass on the picture at its full size, resize to
// the exact target, re-encode.

import sharp from 'sharp';

import { upscaleX4 } from './esrgan.js';
import { planUpscale } from './plan.js';

/**
 * The AI always reads the picture at its full size: shrinking it first to save work garbled small
 * text. Work and memory therefore grow with the original, and this is the largest one it takes on
 * (its 4x result is 128 MP, which was measured to fit in a 2 GB run).
 */
export const MAX_AI_INPUT_MEGAPIXELS = 8;

sharp.cache(false);

/**
 * @param {import('onnxruntime-node').InferenceSession} session
 * @param {Buffer} inputBuffer Encoded image (JPG, PNG, WebP, ...).
 * @param {object} opts
 * @param {number} opts.targetMegapixels
 * @param {boolean} [opts.skipIfLargeEnough]
 * @param {'jpg'|'png'|'webp'} [opts.outputFormat]
 * @param {(msg: string) => void} [opts.onProgress]
 */
export async function upscaleImage(session, inputBuffer, { targetMegapixels, skipIfLargeEnough = true, outputFormat = 'jpg', onProgress }) {
    // rotate() with no argument applies the EXIF orientation, so portrait photos stay upright.
    const base = sharp(inputBuffer, { failOn: 'error', limitInputPixels: 100_000_000 }).rotate();
    const meta = await sharp(inputBuffer).metadata();
    // JPG has no transparency: put transparent images on white instead of letting see-through
    // areas turn black. For PNG/WebP the alpha channel is kept separately (below).
    const rgbSource = meta.hasAlpha && outputFormat === 'jpg' ? base.clone().flatten({ background: '#ffffff' }) : base.clone().removeAlpha();
    const { data, info } = await rgbSource.toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
    const width = info.width;
    const height = info.height;
    const format = meta.format === 'jpeg' ? 'jpg' : meta.format;

    const plan = planUpscale({ width, height, targetMegapixels, skipIfLargeEnough });
    if (plan.action === 'skip') return { skipped: true, width, height, format, plan };

    const inputMp = (width * height) / 1e6;
    if (inputMp > MAX_AI_INPUT_MEGAPIXELS) {
        throw new Error(`This image is ${inputMp.toFixed(1)} MP. The AI can enlarge originals of up to ${MAX_AI_INPUT_MEGAPIXELS} MP, so it wasn't processed.`);
    }
    if (onProgress) onProgress(`AI: ${width}x${height} enlarged 4x`);
    const cur = await upscaleX4(session, data, width, height);

    // Exact target size with a high-quality resampling filter. Enlargements beyond the AI's 4x per
    // side are finished by this ordinary resize.
    let out = sharp(Buffer.from(cur.data.buffer, cur.data.byteOffset, cur.data.byteLength), { raw: { width: cur.width, height: cur.height, channels: 3 } })
        .resize(plan.outWidth, plan.outHeight, { kernel: 'lanczos3', fit: 'fill' });

    // Transparency is kept for PNG and WebP (the alpha channel is resized separately).
    if (meta.hasAlpha && outputFormat !== 'jpg') {
        const alpha = await base.clone().extractChannel('alpha')
            .resize(plan.outWidth, plan.outHeight, { kernel: 'lanczos3', fit: 'fill' }).raw().toBuffer();
        const rgb = await out.raw().toBuffer();
        out = sharp(rgb, { raw: { width: plan.outWidth, height: plan.outHeight, channels: 3 } })
            .joinChannel(alpha, { raw: { width: plan.outWidth, height: plan.outHeight, channels: 1 } });
    }

    if (outputFormat === 'jpg') out = out.jpeg({ quality: 92, chromaSubsampling: '4:4:4', mozjpeg: true });
    else if (outputFormat === 'png') out = out.png({ compressionLevel: 8 });
    else out = out.webp({ quality: 92 });
    const buffer = await out.withMetadata({ density: 300 }).toBuffer();

    return {
        skipped: false,
        buffer,
        width,
        height,
        format,
        outWidth: plan.outWidth,
        outHeight: plan.outHeight,
        factor: plan.factor,
        reachesTarget: plan.reachesTarget,
        aiInputPixels: width * height,
    };
}
