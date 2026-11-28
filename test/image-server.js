// Tiny static image host for tests: serves generated images, redirects and errors.
import http from 'node:http';
import sharp from 'sharp';

export function createImageServer() {
    const files = new Map();
    let base = '';
    const server = http.createServer((req, res) => {
        const path = new URL(req.url, 'http://x').pathname;
        if (path.startsWith('/redirect/')) {
            res.writeHead(302, { Location: path.replace('/redirect', '/img') });
            return res.end();
        }
        const f = files.get(path);
        if (!f) {
            res.writeHead(404);
            return res.end('not found');
        }
        res.writeHead(200, { 'Content-Type': f.type });
        return res.end(f.body);
    });
    return {
        server,
        /** A detailed test picture: gradient, stripes and text-like edges, so upscaling has real work to do. */
        async addImage(name, width, height, format = 'jpeg', { alpha = false, orientation } = {}) {
            const svg = `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
                <defs><linearGradient id="g"><stop offset="0" stop-color="#1d4e89"/><stop offset="1" stop-color="#f6aa1c"/></linearGradient></defs>
                <rect width="100%" height="100%" fill="url(#g)" ${alpha ? 'fill-opacity="0.6"' : ''}/>
                ${Array.from({ length: 12 }, (_, i) => `<rect x="${(i * width) / 12}" y="${height / 3}" width="${width / 30}" height="${height / 3}" fill="#fff"/>`).join('')}
                <circle cx="${width / 2}" cy="${height / 2}" r="${Math.min(width, height) / 5}" fill="none" stroke="#111" stroke-width="${Math.max(1, width / 150)}"/>
            </svg>`;
            let img = sharp(Buffer.from(svg));
            if (!alpha) img = img.flatten({ background: '#ffffff' });
            if (orientation) img = img.withMetadata({ orientation });
            const body = await img.toFormat(format).toBuffer();
            files.set(`/img/${name}`, { body, type: `image/${format}` });
            return `${base}/img/${name}`;
        },
        addFile(name, body, type) {
            files.set(`/img/${name}`, { body, type });
            return `${base}/img/${name}`;
        },
        async listen(port = 0) {
            await new Promise((r) => server.listen(port, '127.0.0.1', r));
            base = `http://127.0.0.1:${server.address().port}`;
            return base;
        },
        close: () => new Promise((r) => server.close(r)),
    };
}
