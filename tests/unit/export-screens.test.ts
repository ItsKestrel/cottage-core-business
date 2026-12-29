// The script that copies the screens out for a build with no web server of its own.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { exportScreens } from '../../scripts/export-screens.mjs';
import { layoutModules, routeIds } from '../../src/lib/backend/registry';
import { SERVER_ONLY } from './helpers/server-only';

const repo = process.cwd();
let dir: string;
beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), 'export-screens-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const put = (path: string, text: string) => {
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, text);
};

it('leaves out every server file', () => {
	const files = exportScreens(dir);
	const server = files.filter((f) =>
		/(^|\/)\+server\.ts$|\.server\.ts$|^src\/(service-worker|lib\/server|lib\/backend\/server)\//.test(
			f
		)
	);
	expect(server).toEqual([]);
	expect(existsSync(join(dir, 'src/lib/core/db/schema.ts'))).toBe(true);
	expect(existsSync(join(dir, 'src/app.css'))).toBe(true);
	expect(existsSync(join(dir, 'drizzle/meta/_journal.json'))).toBe(true);
	expect(existsSync(join(dir, 'static/icons/icon-192.png'))).toBe(true);
});

it('leaves out the server-only pages', () => {
	exportScreens(dir);
	for (const file of SERVER_ONLY.filter((f) => f.endsWith('/+page.server.ts'))) {
		const page = join('src/routes', file.replace('+page.server.ts', '+page.svelte'));
		expect(existsSync(join(dir, page)), page).toBe(false);
	}
});

it('keeps every page and layout with a backend', () => {
	exportScreens(dir);
	const has = (id: string, name: string) => existsSync(join(dir, 'src/routes', id, name));
	expect(routeIds.length).toBeGreaterThan(50);
	expect(routeIds.filter((id) => !has(id, 'page.backend.ts'))).toEqual([]);
	const drawn = (id: string) => has(id, '+page.svelte') || has(id, '+page.ts');
	expect(routeIds.filter((id) => !drawn(id))).toEqual([]);
	expect(Object.keys(layoutModules).filter((id) => !has(id, 'layout.backend.ts'))).toEqual([]);
});

it('the overlay wins, and adds its own files', () => {
	const overlay = join(dir, 'overlay');
	put(join(overlay, 'src/lib/impl/transport.ts'), '// mine\n');
	put(join(overlay, 'src/routes/unlock/+page.svelte'), 'Locked\n');
	const out = join(dir, 'out');
	exportScreens(out, { overlay });
	expect(readFileSync(join(out, 'src/lib/impl/transport.ts'), 'utf8')).toBe('// mine\n');
	expect(existsSync(join(out, 'src/routes/unlock/+page.svelte'))).toBe(true);
});

it('a second export leaves nothing behind from the first', () => {
	exportScreens(dir);
	put(join(dir, 'src/lib/old.ts'), '');
	exportScreens(dir);
	expect(existsSync(join(dir, 'src/lib/old.ts'))).toBe(false);
});

it('refuses to write into the source folder, over the repo or around it', () => {
	for (const out of [repo, resolve(repo, '..'), join(repo, 'src'), join(repo, 'src/lib/x')])
		expect(() => exportScreens(out), out).toThrow(/can't export/i);
	expect(existsSync(join(repo, 'src/lib/x'))).toBe(false);
});

it("refuses to empty a src folder it didn't make", () => {
	put(join(dir, 'src/mine.ts'), 'keep');
	expect(() => exportScreens(dir)).toThrow(/didn't make/);
	expect(readFileSync(join(dir, 'src/mine.ts'), 'utf8')).toBe('keep');
});

it('names a copied file that still imports from a server folder', () => {
	const overlay = join(dir, 'overlay');
	put(join(overlay, 'src/lib/bad.ts'), "import { getDb } from './server/db';\n");
	expect(() => exportScreens(join(dir, 'out'), { overlay })).toThrow(/src\/lib\/bad\.ts/);
});
