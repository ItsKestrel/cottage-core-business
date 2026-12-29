// Serves a folder of static files on a port; any other path gets index.html, as an app would.
import { createReadStream, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';

const [dir, port] = process.argv.slice(2);
const TYPES = {
	'.html': 'text/html',
	'.js': 'text/javascript',
	'.css': 'text/css',
	'.wasm': 'application/wasm',
	'.png': 'image/png'
};

createServer((req, res) => {
	const path = normalize(decodeURIComponent(new URL(req.url, 'http://localhost').pathname));
	let file = join(dir, path);
	if (!file.startsWith(join(dir)) || !statSync(file, { throwIfNoEntry: false })?.isFile())
		file = join(dir, 'index.html');
	res.setHeader('Content-Type', TYPES[extname(file)] ?? 'application/octet-stream');
	createReadStream(file).pipe(res);
}).listen(Number(port));
