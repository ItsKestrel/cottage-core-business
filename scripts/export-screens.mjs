// Copies the app's screens, and the code that loads and saves for them, without the web server:
//
//   node scripts/export-screens.mjs <out> [--overlay <dir>]
//
// For a build that runs without this app's server. The files in the overlay folder are laid over
// the copy: its own src/lib/impl/transport.ts and platform.ts, a root +layout.ts, and so on.
import {
	cpSync,
	existsSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	rmSync,
	writeFileSync
} from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
/** @param {string} p */
const posix = (p) => p.split(sep).join('/');

/**
 * Whether `path` is `dir` or below it.
 * @param {string} path
 * @param {string} dir
 */
const within = (path, dir) => {
	const rel = relative(dir, path);
	return rel === '' || (!isAbsolute(rel) && rel.split(sep)[0] !== '..');
};

const SERVER_FOLDERS = ['src/lib/server', 'src/lib/backend/server', 'src/service-worker'];
const SERVER_FILE = /(^|\/)(\+server|[^/]+\.server)\.(ts|js)$/;
/** Left in the output folder, so a later export knows the src folder there is its own to empty. */
const MARKER = '.exported-screens';

/**
 * @param {string} dir
 * @returns {string[]}
 */
function filesBelow(dir) {
	return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
		e.isDirectory() ? filesBelow(join(dir, e.name)) : [join(dir, e.name)]
	);
}

/** The files of src to copy, relative to the repo. */
function screenFiles() {
	const files = filesBelow(join(repo, 'src')).map((f) => posix(relative(repo, f)));
	const pages = files.filter((f) => /\/\+page(\.server)?\.(svelte|ts)$/.test(f));
	const pageFolders = new Set(pages.map((f) => posix(dirname(f))));
	const serverPages = new Set(
		pages.filter((f) => f.endsWith('/+page.server.ts')).map((f) => posix(dirname(f)))
	);
	/**
	 * A file belongs to the nearest page folder above it, and goes when that page does.
	 * @param {string} file
	 */
	const ofServerPage = (file) => {
		let dir = posix(dirname(file));
		while (dir.startsWith('src/routes')) {
			if (pageFolders.has(dir)) return serverPages.has(dir);
			dir = posix(dirname(dir));
		}
		return false;
	};
	return files.filter(
		(f) =>
			!SERVER_FILE.test(f) && !SERVER_FOLDERS.some((d) => f.startsWith(`${d}/`)) && !ofServerPage(f)
	);
}

/**
 * The imports in `file` that lead into a server folder.
 * @param {string} out
 * @param {string} file
 */
function serverImports(out, file) {
	const text = readFileSync(join(out, file), 'utf8');
	const specs = [...text.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])([^'"\n]+)\1/g)];
	return specs
		.map((m) => m[2])
		.filter((spec) => {
			const target = spec.startsWith('.')
				? posix(relative(out, resolve(out, dirname(file), spec)))
				: spec.replace(/^(\$lib|#lib)\//, 'src/lib/');
			return SERVER_FOLDERS.some((d) => target === d || target.startsWith(`${d}/`));
		});
}

/**
 * Writes the screens to `outDir` and returns the files under its src, relative to it.
 * @param {string} outDir
 * @param {{ overlay?: string }} [options]
 * @returns {string[]}
 */
export function exportScreens(outDir, { overlay } = {}) {
	const out = resolve(outDir);
	if (within(repo, out) || within(out, join(repo, 'src')))
		throw new Error(`Can't export into ${out}: it holds this app's own source`);
	const src = join(out, 'src');
	if (existsSync(src) && readdirSync(src).length > 0 && !existsSync(join(out, MARKER)))
		throw new Error(`Won't empty ${src}: this script didn't make it`);

	mkdirSync(out, { recursive: true });
	writeFileSync(join(out, MARKER), 'Made by scripts/export-screens.mjs, which empties src.\n');
	rmSync(src, { recursive: true, force: true });
	for (const file of screenFiles()) cpSync(join(repo, file), join(out, file));
	for (const dir of ['static', 'drizzle'])
		cpSync(join(repo, dir), join(out, dir), { recursive: true });
	if (overlay) cpSync(resolve(overlay), out, { recursive: true });

	const files = filesBelow(src).map((f) => posix(relative(out, f)));
	const bad = files
		.filter((f) => /\.(ts|js|svelte)$/.test(f))
		.flatMap((f) => serverImports(out, f).map((spec) => `${f} imports ${spec}`));
	if (bad.length) throw new Error(`These still need the server:\n${bad.join('\n')}`);
	return files;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const args = process.argv.slice(2);
	const at = args.indexOf('--overlay');
	const overlay = at === -1 ? undefined : args.splice(at, 2)[1];
	if (args.length !== 1 || (at !== -1 && !overlay)) {
		console.error('Usage: node scripts/export-screens.mjs <out> [--overlay <dir>]');
		process.exit(1);
	}
	try {
		console.log(`Exported ${exportScreens(args[0], { overlay }).length} files to ${args[0]}`);
	} catch (e) {
		console.error(e instanceof Error ? e.message : e);
		process.exit(1);
	}
}
