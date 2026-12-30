import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, relative, resolve, sep, dirname } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(process.cwd());
const posix = (p: string) => p.split(sep).join('/');

function tsFiles(dir: string, skip: (p: string) => boolean = () => false): string[] {
	if (!existsSync(dir)) return [];
	return readdirSync(dir).flatMap((name) => {
		const p = join(dir, name);
		if (skip(p)) return [];
		if (statSync(p).isDirectory()) return tsFiles(p, skip);
		return p.endsWith('.ts') ? [p] : [];
	});
}

function specifiers(text: string): string[] {
	const out: string[] = [];
	const re = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])([^'"\n]+)\1/g;
	for (const m of text.matchAll(re)) out.push(m[2]);
	return out;
}

const intoServer = (file: string, spec: string) =>
	spec.includes('lib/server') ||
	(spec.startsWith('.') &&
		posix(relative(root, resolve(dirname(file), spec))).startsWith('src/lib/server'));

// Files exempt from the rule below. Must stay empty: the core runs where Node doesn't.
const ALLOW_NODE_AND_PROCESS: string[] = [];

// Type-only imports count too: a type from the sqlite driver ties the core to it all the same.
const CORE_BANNED = [/^node:/, /(^|\/)better-sqlite3/, /^@sveltejs\/kit/, /^\$app\//, /^\$env\//];
const BACKEND_BANNED = [/^node:/, /(^|\/)better-sqlite3/];

describe('src/lib/core stays portable', () => {
	const files = tsFiles(join(root, 'src/lib/core'));

	it('has files', () => expect(files.length).toBeGreaterThan(0));

	it('allows no exceptions', () => expect(ALLOW_NODE_AND_PROCESS).toEqual([]));

	it('catches type-only imports of the sqlite driver', () => {
		const spec = specifiers("import type { X } from 'drizzle-orm/better-sqlite3';");
		expect(spec.some((s) => CORE_BANNED.some((re) => re.test(s)))).toBe(true);
	});

	it('imports nothing from node, sqlite, kit or lib/server, and never reads process', () => {
		const problems: string[] = [];
		for (const file of files) {
			const rel = posix(relative(root, file));
			const allowed = ALLOW_NODE_AND_PROCESS.includes(rel);
			const text = readFileSync(file, 'utf8');
			for (const spec of specifiers(text)) {
				if (intoServer(file, spec)) problems.push(`${rel}: ${spec}`);
				else if (!allowed && CORE_BANNED.some((re) => re.test(spec)))
					problems.push(`${rel}: ${spec}`);
			}
			if (!allowed && /\bprocess\./.test(text)) problems.push(`${rel}: process.`);
		}
		expect(problems).toEqual([]);
	});
});

/** What a host calls to run a backend: these take the database lock around it. */
const ENTRY_POINTS = ['src/lib/backend/dispatch.ts', 'src/lib/backend/endpoints.ts'];
/** Performs devices' actions; only the server's endpoints use it. */
const PERFORM = 'src/lib/sync/perform.ts';

describe('backend code stays portable', () => {
	const backendDir = join(root, 'src/lib/backend');
	const backend = tsFiles(
		backendDir,
		(p) =>
			posix(relative(backendDir, p)) === 'server' ||
			posix(relative(backendDir, p)).startsWith('server/')
	);
	const routes = tsFiles(join(root, 'src/routes')).filter((f) =>
		/(page|layout)\.backend\.ts$/.test(f)
	);

	it('imports no node, sqlite or lib/server', () => {
		const problems: string[] = [];
		for (const file of [...backend, ...routes]) {
			const rel = posix(relative(root, file));
			for (const spec of specifiers(readFileSync(file, 'utf8')))
				if (intoServer(file, spec) || BACKEND_BANNED.some((re) => re.test(spec)))
					problems.push(`${rel}: ${spec}`);
		}
		expect(problems).toEqual([]);
	});

	// The endpoint holds the database lock around the whole backend call, and the lock is not
	// reentrant: a backend file taking it again would wait on itself forever.
	// The entry points hosts call take it, so no other backend file may import those either.
	it('never takes the database lock', () => {
		const problems: string[] = [];
		for (const file of [...backend, ...routes]) {
			const rel = posix(relative(root, file));
			if (ENTRY_POINTS.includes(rel)) continue;
			for (const spec of specifiers(readFileSync(file, 'utf8'))) {
				const target = spec.startsWith('.')
					? posix(relative(root, resolve(dirname(file), spec)))
					: spec;
				if (/(^|\/)core\/db\/lock(\.ts)?$/.test(target) || ENTRY_POINTS.includes(`${target}.ts`))
					problems.push(`${rel}: ${spec}`);
			}
			if (/\brunExclusive\b/.test(readFileSync(file, 'utf8')))
				problems.push(`${rel}: runExclusive`);
		}
		expect(problems).toEqual([]);
	});

	it('has backend files to check', () => {
		expect(backend.length).toBeGreaterThan(0);
		expect(routes.length).toBeGreaterThan(0);
	});
});

describe('the backend registry stays on the server', () => {
	// Every file that could end up in the web app's browser code: anything in src but the server
	// endpoints, the server hook (SvelteKit never sends either to the browser), and the entry points,
	// which only those import.
	const all = (dir: string): string[] =>
		readdirSync(dir).flatMap((name) => {
			const p = join(dir, name);
			if (statSync(p).isDirectory()) return all(p);
			return /\.(ts|js|svelte)$/.test(p) ? [p] : [];
		});
	const files = all(join(root, 'src')).filter((f) => {
		const rel = posix(relative(root, f));
		return (
			!rel.startsWith('src/lib/backend/server/') &&
			!rel.endsWith('/+server.ts') &&
			rel !== 'src/hooks.server.ts' &&
			!ENTRY_POINTS.includes(rel) &&
			rel !== PERFORM
		);
	});

	it('is reached only from src/lib/backend/server, the endpoints and the server hook', () => {
		const problems: string[] = [];
		for (const file of files)
			for (const spec of specifiers(readFileSync(file, 'utf8'))) {
				const target = spec.startsWith('.')
					? posix(relative(root, resolve(dirname(file), spec)))
					: spec.replace(/^\$lib\//, 'src/lib/');
				if (
					/(^|\/|#)lib\/backend\/(server(\/|$)|(registry|dispatch|endpoints)(\.ts)?$)/.test(
						target
					) ||
					`${target.replace(/\.ts$/, '')}.ts` === PERFORM
				)
					problems.push(`${posix(relative(root, file))}: ${spec}`);
			}
		expect(problems).toEqual([]);
	});

	it('has files to check', () => expect(files.length).toBeGreaterThan(0));
});
