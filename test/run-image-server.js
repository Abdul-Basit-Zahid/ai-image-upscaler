// Serves test images on port 8797 for local `apify run` tests.
import { createImageServer } from './image-server.js';

const srv = createImageServer();
await srv.listen(8797);
await srv.addImage('photo-800x600.jpg', 800, 600);
await srv.addImage('already-big-3000x2000.jpg', 3000, 2000);
await srv.addImage('logo-300x200-transparent.png', 300, 200, 'png', { alpha: true });
srv.addFile('a-web-page.html', Buffer.from('<html><body>Not an image</body></html>'), 'text/html');
srv.addFile('not-an-image.jpg', Buffer.from('hello'), 'image/jpeg');
console.log('Test images ready on http://127.0.0.1:8797/img/');
