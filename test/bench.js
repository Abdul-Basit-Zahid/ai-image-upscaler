// Measures upscaling speed with a fixed number of CPU threads.
// Usage: node test/bench.js [threads]
import sharp from 'sharp';
import { loadModel, upscaleX4 } from '../src/esrgan.js';

const threads = Number(process.argv[2] || 1);
const session = await loadModel(new URL('../model/realesr-general-x4v3.onnx', import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1'), threads);

for (const [w, h] of [[256, 256], [512, 512], [1000, 1000]]) {
    // A detailed synthetic test image (noise + gradient) so timing isn't flattered by flat colours.
    const noise = Buffer.alloc(w * h * 3);
    for (let i = 0; i < noise.length; i++) noise[i] = (i * 2654435761) % 251;
    const { data } = await sharp(noise, { raw: { width: w, height: h, channels: 3 } }).blur(1.2).raw().toBuffer({ resolveWithObject: true });
    const t = Date.now();
    const out = await upscaleX4(session, data, w, h);
    const s = (Date.now() - t) / 1000;
    const inMp = (w * h) / 1e6;
    console.log(`${threads} thread(s): ${w}x${h} (${inMp.toFixed(2)} MP in) -> ${out.width}x${out.height} in ${s.toFixed(1)} s  =  ${(s / inMp).toFixed(1)} s per input MP`);
}
