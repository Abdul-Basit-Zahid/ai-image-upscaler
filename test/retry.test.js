import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

import { requestWithRetry } from '../src/http.js';

async function busyHost(statuses, headers = {}) {
    let hits = 0;
    const server = http.createServer((req, res) => {
        const status = statuses[Math.min(hits++, statuses.length - 1)];
        res.writeHead(status, headers);
        res.end(status === 200 ? 'image-bytes' : 'busy');
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    return { url: `http://127.0.0.1:${server.address().port}/a.jpg`, hits: () => hits, close: () => new Promise((r) => server.close(r)) };
}

const run = async (statuses, headers) => {
    const host = await busyHost(statuses, headers);
    const waits = [];
    const res = await requestWithRetry(host.url, { allowPrivate: true }, { sleep: async (ms) => waits.push(ms) });
    await host.close();
    return { status: res.status, hits: host.hits(), waits };
};

test('a busy image host is retried, waiting as long as it asks', async () => {
    assert.deepEqual(await run([429, 200], { 'retry-after': '7' }), { status: 200, hits: 2, waits: [7000] });
    assert.deepEqual(await run([503, 503, 200]), { status: 200, hits: 3, waits: [3000, 6000] });
});

test('retries stop after two, long waits are capped, and 404 is not retried', async () => {
    assert.deepEqual(await run([429], { 'retry-after': '3600' }), { status: 429, hits: 3, waits: [20000, 20000] });
    assert.deepEqual(await run([404]), { status: 404, hits: 1, waits: [] });
});

test('the built-in sample picture is a small readable JPG', async () => {
    const m = await sharp(fileURLToPath(new URL('../assets/sample.jpg', import.meta.url))).metadata();
    assert.deepEqual([m.format, m.width, m.height], ['jpeg', 480, 360]);
});
