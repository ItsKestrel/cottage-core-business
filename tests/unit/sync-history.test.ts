import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync } from 'fflate';
import { newScope, runInScope } from '../../src/lib/core/action-scope';
import type { CoreDb } from '../../src/lib/core/db/types';
import {
	changes,
	customers,
	editHistory,
	syncDevices,
	syncReceipts
} from '../../src/lib/core/db/schema';
import type { Files } from '../../src/lib/core/files';
import { savePhoto } from '../../src/lib/core/photos';
import { setProductForSale, updateProduct } from '../../src/lib/core/products/products';
import { setRecipePhoto } from '../../src/lib/core/recipes/recipes';
import { serverFiles } from '../../src/lib/server/files';
import { KEEP_MS, lastEdit, pruneSync, withHistory } from '../../src/lib/sync/history';
import { recordForm } from '../../src/lib/sync/records';
import { setRecording } from '../../src/lib/sync/tables';
import { jpg, seedBusiness, type Business } from './helpers/business';
import { openTestDb } from './helpers/db';
import { memoryFiles } from './helpers/memory-files';

let db: CoreDb;
let files: Files;
let b: Business;
beforeEach(async () => {
	db = await openTestDb();
	files = memoryFiles();
	b = await seedBusiness(db, files);
	await connect('phone-1');
});
const connect = async (id: string, receivedN = 0) =>
	await db
		.insert(syncDevices)
		.values({ id, userId: 'quinn', label: 'Device', tokenHash: id, createdAt: 1, receivedN })
		.run();
const product = (priceCents: number, over = {}) => ({
	name: 'Cookie box',
	priceCents,
	taxable: true,
	forSale: true,
	color: null,
	...over
});
const edit = (fn: () => Promise<unknown>, kind: 'product' | 'product-sale' = 'product') =>
	withHistory({ db, files, ref: { kind, id: b.cookieBox }, userId: 'sam' }, fn);
const history = async () => await db.select().from(editHistory).all();

it('keeps the version before, who and when', async () => {
	const before = await recordForm(db, files, { kind: 'product', id: b.cookieBox });
	const at = Date.now() - 5000;
	await runInScope(newScope({ now: at }), () =>
		edit(async () => updateProduct(db, b.cookieBox, product(700)))
	);
	expect(await lastEdit(db, { kind: 'product', id: b.cookieBox })).toEqual({
		at,
		byName: 'Sam',
		before
	});
});

it('saving without a change keeps nothing', async () => {
	await edit(async () => updateProduct(db, b.cookieBox, product(600)));
	expect(await history()).toEqual([]);
});

it('with no device ever connected keeps nothing', async () => {
	await db.delete(syncDevices).run();
	await edit(async () => updateProduct(db, b.cookieBox, product(700)));
	expect(await history()).toEqual([]);
});

it('a failed edit keeps nothing', async () => {
	await expect(edit(() => Promise.reject(new Error('no')))).rejects.toThrow('no');
	expect(await history()).toEqual([]);
});

it('the latest edit is found, of the whole record when a part of it was edited', async () => {
	await edit(async () => updateProduct(db, b.cookieBox, product(700)));
	await runInScope(newScope({ now: Date.now() + 10 }), () =>
		edit(async () => setProductForSale(db, b.cookieBox, false), 'product-sale')
	);
	const last = (await lastEdit(db, { kind: 'product', id: b.cookieBox }))!;
	expect(last.before.fields).toContainEqual(['price', '7.00']);
	expect(last.before.fields).toContainEqual(['forSale', 'on']);
	expect(await lastEdit(db, { kind: 'product-sale', id: b.cookieBox })).toEqual(last);
});

it("a replaced photo's old picture is kept and can be read", async () => {
	const ref = { kind: 'recipe-photo', id: b.cookies } as const;
	await withHistory({ db, files, ref, userId: null }, async () =>
		setRecipePhoto(db, b.cookies, await savePhoto(files, 'recipe', b.cookies, jpg(9)))
	);
	const { before } = (await lastEdit(db, ref))!;
	expect(before.photo!.area).toBe('replaced');
	expect(await files.read('replaced', before.photo!.name)).toEqual(jpg(1));
	expect(await files.read('photos', `recipe-${b.cookies}.jpg`)).toEqual(jpg(9));
});

it('an edit that leaves the photo alone copies no picture', async () => {
	await edit(async () => updateProduct(db, b.cookieBox, product(700)));
	expect(await files.list('replaced')).toEqual([]);
});

describe('pruning', () => {
	const now = Date.now();
	const names = async () => (await db.select().from(changes).all()).map((c) => c.rowKey);
	const addCustomers = async () => {
		await setRecording(db, true);
		for (const id of ['a', 'b', 'c'])
			await db.insert(customers).values({ id, name: id, nameKey: id, createdAt: 1 }).run();
		return (await db.select().from(changes).all()).map((c) => c.n);
	};

	it('removes history, pictures and receipts older than 90 days', async () => {
		for (const [name, at] of [
			['old', now - KEEP_MS - 1],
			['new', now - KEEP_MS + 1000]
		] as const) {
			await files.write('replaced', `${name}.jpg`, jpg(1));
			await db
				.insert(editHistory)
				.values({ id: name, kind: 'x', recordId: 'x', before: '{}', photo: `${name}.jpg`, at })
				.run();
			await db
				.insert(syncReceipts)
				.values({ actionId: name, deviceId: 'phone-1', answer: '{}', at })
				.run();
		}
		await pruneSync(db, files, now);
		expect((await history()).map((h) => h.id)).toEqual(['new']);
		expect(await files.list('replaced')).toEqual(['new.jpg']);
		expect((await db.select().from(syncReceipts).all()).map((r) => r.actionId)).toEqual(['new']);
	});

	it('removes the changes every connected device has', async () => {
		const [n1, n2] = await addCustomers();
		await db.update(syncDevices).set({ receivedN: n2 }).run();
		await connect('phone-2', n1);
		await pruneSync(db, files, now);
		expect(await names()).toEqual(['["b"]', '["c"]']);
	});

	it("doesn't wait for a device silent for 90 days, or for a disconnected one", async () => {
		await addCustomers();
		await db
			.update(changes)
			.set({ at: now - KEEP_MS - 1 })
			.run();
		await db.insert(customers).values({ id: 'd', name: 'd', nameKey: 'd', createdAt: 1 }).run();
		await pruneSync(db, files, now);
		expect(await names()).toEqual(['["d"]']);
		await db.update(syncDevices).set({ tokenHash: null }).run();
		await pruneSync(db, files, now);
		expect(await names()).toEqual([]);
	});
});

it('a backup holds no replaced pictures', async () => {
	const dir = mkdtempSync(join(tmpdir(), 'history-'));
	vi.stubEnv('DATA_DIR', dir);
	const { closeDb, getDb } = await import('../../src/lib/server/db');
	const { createBackup } = await import('../../src/lib/server/backup/create');
	try {
		getDb();
		const disk = serverFiles();
		await disk.write('replaced', 'old.jpg', jpg(1));
		await disk.write('photos', 'recipe.jpg', jpg(2));
		expect(existsSync(join(dir, 'replaced', 'old.jpg'))).toBe(true);
		const { path } = await createBackup('manual', { now: Date.now() });
		expect(Object.keys(unzipSync(readFileSync(path))).sort()).toEqual([
			'app.db',
			'manifest.json',
			'photos/recipe.jpg'
		]);
	} finally {
		closeDb();
		vi.unstubAllEnvs();
		rmSync(dir, { recursive: true, force: true });
	}
});

it('pictures no history names are removed', async () => {
	await files.write('replaced', 'left-behind.jpg', jpg(1));
	await pruneSync(db, files, Date.now());
	expect(await files.list('replaced')).toEqual([]);
});
