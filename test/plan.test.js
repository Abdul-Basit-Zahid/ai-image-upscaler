import test from 'node:test';
import assert from 'node:assert/strict';

import { billableMegapixels, pickImageUrl, planUpscale } from '../src/plan.js';

test('plans the smallest factor that reaches the target', () => {
    const p = planUpscale({ width: 1000, height: 1000, targetMegapixels: 4 });
    assert.equal(p.action, 'upscale');
    assert.equal(p.factor, 2);
    assert.equal(p.outWidth, 2000);
    assert.equal(p.reachesTarget, true);
});

test('rounds the factor up so the target is never missed', () => {
    const p = planUpscale({ width: 1024, height: 768, targetMegapixels: 4 });
    assert.ok(p.outWidth * p.outHeight >= 4e6, `${p.outWidth}x${p.outHeight}`);
    assert.equal(p.factor, 2.26);
});

test('skips images that already meet the target', () => {
    const p = planUpscale({ width: 3000, height: 2000, targetMegapixels: 4 });
    assert.equal(p.action, 'skip');
});

test('can force upscaling of big images when skipping is off', () => {
    const p = planUpscale({ width: 3000, height: 2000, targetMegapixels: 4, skipIfLargeEnough: false });
    assert.equal(p.action, 'upscale');
    assert.equal(p.factor, 1);
});

test('caps the factor at 10 and reports when the target is out of reach', () => {
    const p = planUpscale({ width: 100, height: 100, targetMegapixels: 4 });
    assert.equal(p.factor, 10);
    assert.equal(p.outWidth, 1000);
    assert.equal(p.reachesTarget, false);
});

test('billable megapixels round to nearest, minimum 1', () => {
    assert.equal(billableMegapixels(2000, 2000), 4);
    assert.equal(billableMegapixels(2312, 1734), 4); // 4.01 MP
    assert.equal(billableMegapixels(1920, 1080), 2); // 2.07 MP
    assert.equal(billableMegapixels(1400, 1000), 1); // 1.4 MP
    assert.equal(billableMegapixels(3000, 2900), 9); // 8.7 MP
    assert.equal(billableMegapixels(100, 100), 1);
});

test('finds image URLs in common dataset fields', () => {
    assert.equal(pickImageUrl({ imageUrl: 'https://a/1.jpg' }), 'https://a/1.jpg');
    assert.equal(pickImageUrl({ images: ['https://a/2.jpg'] }, 'images'), 'https://a/2.jpg');
    assert.equal(pickImageUrl({ photo: { url: 'https://a/3.jpg' } }), 'https://a/3.jpg');
    assert.equal(pickImageUrl({ media: { cover: 'https://a/4.jpg' } }, 'media/cover'), 'https://a/4.jpg');
    assert.equal(pickImageUrl({ title: 'no image' }), null);
});
