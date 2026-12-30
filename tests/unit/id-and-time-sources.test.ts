// Work done on another device is performed again here with the ids and time it had there. That only
// holds while shared code takes both from the action scope.
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');
const under = (dir: string) =>
	readdirSync(join(root, dir), { recursive: true, encoding: 'utf8' }).map((f) =>
		`${dir}/${f}`.replaceAll('\\', '/')
	);
const files = [
	...under('src/lib/core').filter(
		(f) => /(?<!\.test)\.ts$/.test(f) && !f.endsWith('/action-scope.ts')
	),
	...under('src/routes').filter((f) => f.endsWith('/page.backend.ts'))
].map((name) => ({ name, text: readFileSync(join(root, name), 'utf8') }));

it('no shared code makes its own ids or reads the time itself', () => {
	const own = /randomUUID|Date\.now\(|new Date\(\)/;
	expect(files.length).toBeGreaterThan(100);
	expect(files.filter((f) => own.test(f.text)).map((f) => f.name)).toEqual([]);
});

it('every id has a label of its own', () => {
	const labels = files.flatMap((f) => [...f.text.matchAll(/\bnewId\(([^)]*)\)/g)].map((m) => m[1]));
	expect(labels.length).toBeGreaterThan(40);
	expect(labels.filter((l) => !/^'[a-z-]+'$/.test(l))).toEqual([]);
	expect(labels.filter((l, i) => labels.indexOf(l) !== i)).toEqual([]);
});
