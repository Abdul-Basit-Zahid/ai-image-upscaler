import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

import { loadModel, upscaleX4 } from '../src/esrgan.js';
import { assertPublicUrl, request } from '../src/http.js';
import { upscaleImage } from '../src/upscale.js';
import { createImageServer } from './image-server.js';

const MODEL = fileURLToPath(new URL('../model/realesr-general-x4v3.onnx', import.meta.url));
const session = await loadModel(MODEL, 4);

async function picture(w, h, format = 'jpeg', opts = {}) {
    const srv = createImageServer();
    await srv.listen();
    const url = await srv.addImage('p', w, h, format, opts);
    const res = await request(url, { allowPrivate: true });
    await srv.close();
    return res.body;
}

test('the AI output of a tile matches a whole-image run (no visible seams)', async () => {
    // Detailed noise texture: the hardest case for seams.
    const w = 300;
    const h = 200;
    const noise = Buffer.alloc(w * h * 3);
    for (let i = 0; i < noise.length; i++) noise[i] = (i * 2654435761) % 251;
    const { data } = await sharp(noise, { raw: { width: w, height: h, channels: 3 } }).blur(1.5).raw().toBuffer({ resolveWithObject: true });
    const tiled = await upscaleX4(session, data, w, h, { tile: 96 }); // default 24 px overlap, many tile borders
    const whole = await upscaleX4(session, data, w, h, { tile: 1000 });
    assert.equal(tiled.width, 1200);
    assert.equal(tiled.height, 800);
    let maxDiff = 0;
    for (let i = 0; i < whole.data.length; i++) maxDiff = Math.max(maxDiff, Math.abs(whole.data[i] - tiled.data[i]));
    assert.ok(maxDiff <= 4, `tiles differ from the whole image by up to ${maxDiff}/255`);
});

test('upscales a 640x480 JPG to at least 4 MP, as a real JPG', async () => {
    const r = await upscaleImage(session, await picture(640, 480), { targetMegapixels: 4 });
    assert.equal(r.skipped, false);
    assert.ok(r.outWidth * r.outHeight >= 4e6);
    const meta = await sharp(r.buffer).metadata();
    assert.equal(meta.format, 'jpeg');
    assert.equal(meta.width, r.outWidth);
    assert.equal(meta.height, r.outHeight);
});

test('the AI reads the whole original, even for a small enlargement', async () => {
    // 1000x750 to 1 MP is only 1.16x per side. Shrinking before the AI here garbled small text.
    const r = await upscaleImage(session, await picture(1000, 750), { targetMegapixels: 1 });
    assert.equal(r.aiInputPixels, 1000 * 750);
    assert.ok(r.outWidth * r.outHeight >= 1e6);
});

test('very small images: one AI pass, the rest an ordinary resize', async () => {
    const r = await upscaleImage(session, await picture(120, 90), { targetMegapixels: 1 });
    assert.equal(r.aiInputPixels, 120 * 90);
    assert.ok(r.factor > 4);
    assert.ok(r.outWidth * r.outHeight >= 1e6);
});

test('originals over 8 MP that would need enlarging are refused before the AI runs', async () => {
    await assert.rejects(upscaleImage(session, await picture(3000, 2800), { targetMegapixels: 16 }), /up to 8 MP/);
});

test('keeps transparency for PNG output', async () => {
    const r = await upscaleImage(session, await picture(300, 200, 'png', { alpha: true }), { targetMegapixels: 1, outputFormat: 'png' });
    const meta = await sharp(r.buffer).metadata();
    assert.equal(meta.format, 'png');
    assert.equal(meta.channels, 4);
});

test('transparent images saved as JPG get a white background, not black', async () => {
    const srv = createImageServer();
    await srv.listen();
    // Fully transparent canvas with one small opaque square.
    const png = await sharp({ create: { width: 200, height: 150, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
        .composite([{ input: { create: { width: 40, height: 40, channels: 4, background: '#cc0000' } }, left: 80, top: 55 }]).png().toBuffer();
    await srv.close();
    const r = await upscaleImage(session, png, { targetMegapixels: 1, outputFormat: 'jpg' });
    const { data } = await sharp(r.buffer).extract({ left: 10, top: 10, width: 1, height: 1 }).raw().toBuffer({ resolveWithObject: true });
    assert.ok(data[0] > 240 && data[1] > 240 && data[2] > 240, `corner pixel is ${[...data]}`);
});

test('turns EXIF-rotated photos upright', async () => {
    // Stored as 400x300 with "rotate 90" orientation, so it should come out portrait.
    const r = await upscaleImage(session, await picture(400, 300, 'jpeg', { orientation: 6 }), { targetMegapixels: 1 });
    assert.ok(r.outHeight > r.outWidth, `${r.outWidth}x${r.outHeight}`);
});

test('skips images that already meet the target', async () => {
    const r = await upscaleImage(session, await picture(2400, 1800), { targetMegapixels: 4 });
    assert.equal(r.skipped, true);
});

test('rejects files that are not images', async () => {
    await assert.rejects(upscaleImage(session, Buffer.from('hello'), { targetMegapixels: 4 }));
});

test('blocks private network URLs unless explicitly allowed', async () => {
    await assert.rejects(assertPublicUrl('http://127.0.0.1/x.jpg'), /private network/);
    await assert.rejects(assertPublicUrl('http://192.168.1.5/x.jpg'), /private network/);
    await assert.rejects(assertPublicUrl('file:///etc/passwd'), /Only http and https/);
    await assert.rejects(assertPublicUrl('http://localhost/x.jpg'), /private network/);
    const ok = await assertPublicUrl('http://127.0.0.1/x.jpg', { allowPrivate: true });
    assert.equal(ok.hostname, '127.0.0.1');
});

test('follows redirects and enforces the size limit', async () => {
    const srv = createImageServer();
    const base = await srv.listen();
    try {
        await srv.addImage('r.jpg', 50, 50);
        const res = await request(`${base}/redirect/r.jpg`, { allowPrivate: true });
        assert.equal(res.status, 200);
        assert.ok(res.url.endsWith('/img/r.jpg'));
        srv.addFile('big.bin', Buffer.alloc(2 * 1024 * 1024), 'application/octet-stream');
        await assert.rejects(request(`${base}/img/big.bin`, { allowPrivate: true, maxBytes: 1024 * 1024 }), /larger than 1 MB/);
    } finally {
        await srv.close();
    }
});
