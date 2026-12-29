import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { transport } from '../../src/lib/impl/transport';
import { SERVER_ONLY } from './helpers/server-only';

const root = process.cwd();
const posix = (p: string) => p.split(sep).join('/');

describe("the web's transport", () => {
	afterEach(() => vi.unstubAllGlobals());

	it('asks the server at the same path, with the same options', async () => {
		const fetch = vi.fn(async () => new Response('ok'));
		vi.stubGlobal('fetch', fetch);
		const init = { method: 'POST', redirect: 'manual' } as const;
		expect(await (await transport.request('/keepalive', init)).text()).toBe('ok');
		expect(fetch).toHaveBeenCalledWith('/keepalive', init);
	});

	it("uses a load's own fetch when given one", async () => {
		const global = vi.fn();
		vi.stubGlobal('fetch', global);
		const own = vi.fn(async () => new Response('own'));
		const res = await transport.request('/api/load?key=x', undefined, own);
		expect(await res.text()).toBe('own');
		expect(global).not.toHaveBeenCalled();
	});

	it('shows an image from its own path, with nothing to wait for', () => {
		expect(transport.image('/products/p1/photo')).toMatchObject({ src: '/products/p1/photo' });
	});
});

describe('screens ask through the transport', () => {
	const walk = (dir: string): string[] =>
		readdirSync(dir).flatMap((name) => {
			const p = join(dir, name);
			return statSync(p).isDirectory() ? walk(p) : [p];
		});
	/** Pages that only the web server has, and what only they use, may call it directly. */
	const serverPages = SERVER_ONLY.filter((f) => f.endsWith('/+page.server.ts')).map(
		(f) => `src/routes/${f.replace(/\+page\.server\.ts$/, '')}`
	);
	const allowed = (rel: string) =>
		rel === 'src/lib/components/RestoreFromFile.svelte' ||
		serverPages.some((dir) => rel.startsWith(dir) && !rel.slice(dir.length).includes('/'));
	const files = ['src/lib/components', 'src/lib/offline', 'src/routes']
		.flatMap((dir) => walk(resolve(root, dir)))
		.concat(resolve(root, 'src/lib/backend/client.ts'))
		.filter((f) => /\.(svelte|ts)$/.test(f) && !/(\+server|\.server|\.backend)\.ts$/.test(f));

	it('and never fetch on their own', () => {
		const problems = files.flatMap((file) => {
			const rel = posix(relative(root, file));
			if (allowed(rel)) return [];
			return readFileSync(file, 'utf8')
				.split('\n')
				.flatMap((line, i) => (/\bfetch\(/.test(line) ? [`${rel}:${i + 1}`] : []));
		});
		expect(problems).toEqual([]);
	});
});
