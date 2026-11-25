import { isHttpError } from '@sveltejs/kit';
import { openDb, type AppDb } from '../../src/lib/server/db';
import { settings } from '../../src/lib/server/db/schema';
import { createOwner } from '../../src/lib/server/users';
import { createItem } from '../../src/lib/server/inventory/items';
import { recordOpening } from '../../src/lib/server/inventory/ledger';
import { archiveRecipe, saveRecipe } from '../../src/lib/server/recipes/recipes';
import type { RecipeDraft } from '../../src/lib/recipe-draft';

let db: AppDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { load } from '../../src/routes/bake/[id]/+page.server';

type Fn = (e: unknown) => any;
const bakeLoad = (id: string, query = '') =>
	(load as unknown as Fn)({
		params: { id },
		url: new URL(`http://localhost/bake/${id}${query}`)
	});

let flour: string;
let sugar: string;
let box: string;
beforeEach(async () => {
	db = openDb(':memory:');
	await createOwner(db, {
		username: 'quinn',
		displayName: 'Quinn',
		password: 'password123',
		pin: '1234',
		businessName: 'Quinn Bakes',
		currency: 'USD',
		timezone: 'UTC'
	});
	const mass = {
		kind: 'ingredient' as const,
		dimension: 'mass' as const,
		displayUnit: 'g' as const
	};
	flour = createItem(db, { name: 'Flour', ...mass }).id;
	sugar = createItem(db, { name: 'Sugar', ...mass }).id;
	box = createItem(db, {
		name: 'Box',
		kind: 'packaging',
		dimension: 'count',
		displayUnit: 'each'
	}).id;
	for (const [itemId, qtyBase] of [
		[flour, 2267.96],
		[sugar, 5000],
		[box, 100]
	] as const)
		recordOpening(db, {
			itemId,
			qtyBase,
			unitCostCents: 0.22,
			occurredAt: Date.now() - 1000,
			userId: null
		});
});

const cookies = (over: Partial<RecipeDraft> = {}): RecipeDraft => ({
	name: 'Cookies',
	yieldCount: '24',
	productId: '',
	newProduct: { name: 'Cookie', price: '3.00' },
	method: 'Mix the dry things\nBake 12 minutes',
	notes: '',
	containers: [
		{ key: 'c1', name: 'Dry mix' },
		{ key: 'c2', name: 'Sweet' }
	],
	lines: [
		{ key: 'b', kind: 'ingredient', itemId: sugar, amount: '200', unit: 'g', container: 'c2' },
		{ key: 'a', kind: 'ingredient', itemId: flour, amount: '500', unit: 'g', container: 'c1' },
		{ key: 'd', kind: 'ingredient', itemId: sugar, amount: '1.5', unit: 'g', container: null },
		{ key: 'p', kind: 'packaging', itemId: box, amount: '1', unit: 'each', per: 'item' },
		{ key: 'x', kind: 'extra', description: 'Oven gas', cost: '0.50', per: 'batch' }
	],
	...over
});

describe('bake load', () => {
	it('scales amounts in the typed unit and the yield', () => {
		const id = saveRecipe(db, cookies());
		const v = bakeLoad(id, '?batches=2');
		expect(v.batches).toBe(2);
		expect(v.yieldCount).toBe(48);
		expect(v.name).toBe('Cookies');
		expect(v.containers[0].lines).toEqual([{ name: 'Flour', amount: '1000', unit: 'g' }]);
		expect(v.duringBaking).toEqual([{ name: 'Sugar', amount: '3', unit: 'g' }]);
		expect(v.steps).toEqual(['Mix the dry things', 'Bake 12 minutes']);
	});

	it('returns exactly the baking view shape', () => {
		const id = saveRecipe(db, cookies());
		const v = bakeLoad(id);
		expect(Object.keys(v).sort()).toEqual(
			[
				'id',
				'name',
				'batches',
				'yieldCount',
				'photo',
				'lockMinutes',
				'containers',
				'duringBaking',
				'steps',
				'warnings'
			].sort()
		);
		expect(v.photo).toBe(false);
		expect(v.lockMinutes).toBe(60);
		expect(Object.keys(v.containers[0]).sort()).toEqual(['lines', 'name', 'number']);
	});

	it('lists containers in number order', () => {
		const id = saveRecipe(db, cookies());
		const v = bakeLoad(id);
		expect(v.containers.map((c: { number: number; name: string }) => [c.number, c.name])).toEqual([
			[1, 'Dry mix'],
			[2, 'Sweet']
		]);
	});

	it('carries no money at all', () => {
		const id = saveRecipe(db, cookies());
		const v = bakeLoad(id, '?batches=2');
		expect(JSON.stringify(v)).not.toMatch(/cost|price|cents|margin/i);
		expect(JSON.stringify(v)).not.toMatch(/Oven gas|Box|Cookie"/);
	});

	it('falls back to 1 batch for anything but 0 < n <= 100', () => {
		const id = saveRecipe(db, cookies());
		for (const q of ['?batches=abc', '?batches=0', '?batches=-2', '?batches=101', '', '?batches='])
			expect(bakeLoad(id, q).batches).toBe(1);
		expect(bakeLoad(id, '?batches=100').batches).toBe(100);
		expect(bakeLoad(id, '?batches=1.5').batches).toBe(1.5);
		expect(bakeLoad(id, '?batches=abc').containers[0].lines[0].amount).toBe('500');
	});

	it('uses the baking auto-lock setting', () => {
		db.update(settings).set({ bakingLockMinutes: 0 }).run();
		expect(bakeLoad(saveRecipe(db, cookies())).lockMinutes).toBe(0);
	});

	it('still opens an archived recipe', () => {
		const id = saveRecipe(db, cookies());
		archiveRecipe(db, id);
		expect(bakeLoad(id).name).toBe('Cookies');
	});

	it('404s an unknown recipe', () => {
		try {
			bakeLoad('nope');
			throw new Error('expected a 404');
		} catch (e) {
			expect(isHttpError(e) && e.status).toBe(404);
		}
	});

	it('warns about shortages for this many batches', () => {
		const id = saveRecipe(
			db,
			cookies({
				containers: [{ key: 'c1', name: 'Dry mix' }],
				lines: [
					{ key: 'a', kind: 'ingredient', itemId: flour, amount: '500', unit: 'g', container: 'c1' }
				]
			})
		);
		expect(bakeLoad(id, '?batches=2').warnings).toEqual([]);
		const five = bakeLoad(id, '?batches=5').warnings;
		expect(five).toHaveLength(1);
		expect(five[0]).toMatch(/^Short on Flour: need 2500 g, have 2267.96 g$/);
	});

	it('shows a line with no conversion yet in its typed unit, and warns', () => {
		const id = saveRecipe(
			db,
			cookies({
				containers: [],
				lines: [
					{ key: 'a', kind: 'ingredient', itemId: flour, amount: '2', unit: 'cup', container: null }
				]
			})
		);
		const v = bakeLoad(id, '?batches=2');
		expect(v.duringBaking).toEqual([{ name: 'Flour', amount: '4', unit: 'cup' }]);
		expect(v.warnings).toEqual([
			'Flour: Add how much 1 cup weighs to use volume units for this item'
		]);
	});
});
