import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { Files } from '../../src/lib/core/files';
import { serverFiles } from '../../src/lib/server/files';
import { memoryFiles } from './helpers/memory-files';

const dir = mkdtempSync(join(tmpdir(), 'files-test-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const impls: Array<[string, () => Files]> = [
	['serverFiles', () => serverFiles(mkdtempSync(join(dir, 'd-')))],
	['memoryFiles', () => memoryFiles()]
];

describe.each(impls)('%s', (_label, make) => {
	it('write then read returns the bytes', async () => {
		const f = make();
		await f.write('photos', 'a.jpg', new Uint8Array([1, 2, 3]));
		expect(Array.from((await f.read('photos', 'a.jpg'))!)).toEqual([1, 2, 3]);
	});

	it('read of a missing file is null', async () => {
		expect(await make().read('receipts', 'nope.png')).toBeNull();
	});

	it('remove of a missing file resolves', async () => {
		await expect(make().remove('photos', 'nope.jpg')).resolves.toBeUndefined();
	});

	it('list returns written names', async () => {
		const f = make();
		expect(await f.list('photos')).toEqual([]);
		await f.write('photos', 'a.jpg', new Uint8Array([1]));
		await f.write('photos', 'b.jpg', new Uint8Array([2]));
		await f.write('receipts', 'c.png', new Uint8Array([3]));
		expect((await f.list('photos')).sort()).toEqual(['a.jpg', 'b.jpg']);
	});

	it('a name with .. or a slash is refused', async () => {
		const f = make();
		for (const name of ['../x', 'a/b', 'a\\b', '..']) {
			await expect(f.read('photos', name)).rejects.toThrow('bad file name');
			await expect(f.write('photos', name, new Uint8Array())).rejects.toThrow('bad file name');
			await expect(f.remove('photos', name)).rejects.toThrow('bad file name');
		}
	});
});
