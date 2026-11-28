// Runs the whole Actor twice on the same storage, as happens when a run is restarted or resurrected.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { createImageServer } from './image-server.js';

const MAIN = fileURLToPath(new URL('../src/main.js', import.meta.url));

function runActor(storage, input) {
    const inputDir = path.join(storage, 'key_value_stores', 'default');
    fs.mkdirSync(inputDir, { recursive: true });
    fs.writeFileSync(path.join(inputDir, 'INPUT.json'), JSON.stringify(input));
    return new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [MAIN], {
            env: {
                ...process.env,
                CRAWLEE_STORAGE_DIR: storage,
                CRAWLEE_PURGE_ON_START: '0',
                UPSCALER_TEST_ALLOW_PRIVATE: '1',
                ACTOR_TEST_PAY_PER_EVENT: 'true',
                ACTOR_USE_CHARGING_LOG_DATASET: 'true',
            },
        });
        let log = '';
        child.stdout.on('data', (d) => { log += d; });
        child.stderr.on('data', (d) => { log += d; });
        child.on('error', reject);
        child.on('close', (code) => resolve({ code, log }));
    });
}

function readItems(storage, name) {
    const dir = path.join(storage, 'datasets', name);
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir)
        .filter((f) => /^\d+\.json$/.test(f))
        .sort()
        .map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')));
}

test('a restarted run skips finished images and never charges them twice', async () => {
    const images = createImageServer();
    await images.listen();
    const storage = fs.mkdtempSync(path.join(os.tmpdir(), 'upscale-resume-'));
    const small = await images.addImage('small.jpg', 200, 150);
    const big = await images.addImage('big.jpg', 1600, 1300);
    const bad = small.replace('small.jpg', 'missing.jpg');
    const added = await images.addImage('added.jpg', 1300, 1200); // 1.56 MP: billed as 2
    const common = { targetMegapixels: 2 };
    const charged = () => readItems(storage, 'charging_log').filter((e) => e.eventName === 'input-megapixel').reduce((sum, e) => sum + e.chargedCount, 0);
    try {
        const first = await runActor(storage, { ...common, imageUrls: [small, big, bad] });
        assert.equal(first.code, 0, first.log);
        const afterFirst = charged();
        assert.equal(afterFirst, 1, 'a tiny original is billed as 1 MP, whatever the target');

        // Same storage again with one more image: only the new one may be processed.
        const second = await runActor(storage, { ...common, imageUrls: [small, big, bad, added] });
        assert.equal(second.code, 0, second.log);
        assert.match(second.log, /Resuming: 3 image\(s\)/);
        assert.match(second.log, /Done: 2 upscaled, 1 already large enough, 1 failed/);
        assert.equal(charged(), 3, 'only the added 1.56 MP original (2 units) is charged on the second run');
        const rows = readItems(storage, 'default').map((r) => `${r.status} ${r.inputUrl}`);
        assert.deepEqual(rows, [`upscaled ${small}`, `skipped ${big}`, `failed ${bad}`, `upscaled ${added}`]);
        const output = JSON.parse(fs.readFileSync(path.join(storage, 'key_value_stores', 'default', 'OUTPUT.json'), 'utf8'));
        assert.equal(output.megapixelsBilled, 3, 'the summary counts both runs');
    } finally {
        await images.close();
        fs.rmSync(storage, { recursive: true, force: true });
    }
});
