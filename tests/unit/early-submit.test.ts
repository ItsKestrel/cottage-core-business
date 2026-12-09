import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { serverOnlyPaths } from './helpers/server-only';

/** The paths the early-submit guard in src/app.html lets through before the page has started. */
function guardList(): string[] {
	const html = readFileSync(resolve(process.cwd(), 'src/app.html'), 'utf8');
	const list = /var plain = \[([^\]]*)\]/.exec(html);
	if (!list) throw new Error('No plain list in src/app.html');
	return [...list[1].matchAll(/'([^']*)'/g)].map((m) => m[1]);
}

describe('the early-submit guard in app.html', () => {
	it('lets through exactly the screens that still handle plain posts', () => {
		const paths = serverOnlyPaths();
		const plain = guardList();
		// Each server-only page is covered, by its own entry or one above it (setup covers its restore).
		const covered = (path: string) => plain.some((p) => path === p || path.startsWith(p + '/'));
		expect(paths.filter((path) => !covered(path))).toEqual([]);
		// And no entry lets through a page that has moved to the backend.
		expect(plain.filter((p) => !paths.includes(p))).toEqual([]);
	});
});
