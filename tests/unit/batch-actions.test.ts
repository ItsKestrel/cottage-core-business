import { isRedirect } from '@sveltejs/kit';
import { openDb, type AppDb } from '../../src/lib/server/db';
import { createOwner } from '../../src/lib/server/users';
import { createItem } from '../../src/lib/server/inventory/items';
import { recordOpening } from '../../src/lib/server/inventory/ledger';
import { createProduct } from '../../src/lib/server/products/products';
import { saveRecipe } from '../../src/lib/server/recipes/recipes';
import { getKit, markPrepped } from '../../src/lib/server/kitchen/prep';
import { getBatch, listBatches, recordBatch } from '../../src/lib/server/kitchen/batches';
import { batchPreview, preCheckKits, type BatchFormLine } from '../../src/lib/batch-form';
import type { RecipeDraft } from '../../src/lib/recipe-draft';

let db: AppDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { load as listLoad } from '../../src/routes/(app)/batches/+page.server';
import {
	actions as newActions,
	load as newLoad
} from '../../src/routes/(app)/batches/new/+page.server';
import {
	actions as idActions,
	load as idLoad
} from '../../src/routes/(app)/batches/[id]/+page.server';

type Fn = (e: unknown) => Promise<any>;

const day = 86_400_000;
let recipeId: string;
let productId: string;
let flourId: string;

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
	flourId = createItem(db, {
		name: 'Flour',
		kind: 'ingredient',
		dimension: 'mass',
		displayUnit: 'g'
	}).id;
	recordOpening(db, {
		itemId: flourId,
		qtyBase: 5000,
		unitCostCents: 0.2,
		occurredAt: 1,
		userId: null
	});
	productId = createProduct(db, {
		name: 'Cookie',
		priceCents: 300,
		taxable: true,
		forSale: true
	}).id;
	recipeId = saveRecipe(db, {
		name: 'Cookies',
		yieldCount: '12',
		productId,
		method: '',
		notes: '',
		containers: [{ key: 'c1', name: 'Dry mix' }],
		lines: [
			{ key: 'l1', kind: 'ingredient', itemId: flourId, amount: '500', unit: 'g', container: 'c1' }
		],
		extras: []
	} as unknown as RecipeDraft);
});

function post(fn: unknown, values: Record<string, string | string[]>, params = {}) {
	const fd = new FormData();
	for (const [k, v] of Object.entries(values))
		for (const one of Array.isArray(v) ? v : [v]) fd.append(k, one);
	return (fn as Fn)({
		request: new Request('http://localhost/batches/x', { method: 'POST', body: fd }),
		params,
		locals: { user: { id: 'u' } },
		url: new URL('http://localhost/batches/new')
	});
}

async function redirected(p: Promise<unknown>): Promise<string> {
	try {
		const r = await p;
		throw new Error('expected a redirect, got ' + JSON.stringify(r));
	} catch (e) {
		if (!isRedirect(e)) throw e;
		return e.location;
	}
}

const loadAt = (fn: unknown, qs: string, params: Record<string, string> = {}) =>
	(fn as Fn)({ url: new URL('http://localhost/x' + qs), params });

const prep = (batches: number, occurredAt = Date.now() - 2 * day) =>
	markPrepped(db, { recipeId, batches, combined: false, occurredAt, userId: null });
const bake = (batches = 1) =>
	recordBatch(db, {
		recipeId,
		batches,
		kitIds: [],
		madeCount: 12 * batches,
		frozenCount: 0,
		occurredAt: Date.now() - day,
		userId: null
	});

describe('/batches/new', () => {
	it('a valid POST records the batch and redirects to it', async () => {
		const [kit] = prep(1);
		const to = await redirected(
			post(newActions.default, {
				recipe: recipeId,
				batches: '1',
				kit: [kit],
				madeCount: '12',
				frozenCount: '4',
				date: ''
			})
		);
		const [b] = listBatches(db);
		expect(to).toBe(`/batches/${b.id}?saved=1`);
		expect(b).toMatchObject({ madeCount: 12, frozenCount: 4, usedKits: true });
		expect(getKit(db, kit)!.status).toBe('used');
	});

	it('frozen more than made is refused with the values echoed', async () => {
		const [kit] = prep(1);
		const sent = {
			recipe: recipeId,
			batches: '3',
			kit: [kit],
			madeCount: '5',
			frozenCount: '6',
			date: '2026-01-02'
		};
		const r = await post(newActions.default, sent);
		expect(r.status).toBe(400);
		expect(r.data.fields.frozenCount).toBe("Frozen can't be more than made");
		expect(r.data.values).toEqual({
			recipe: recipeId,
			batches: '3',
			kitIds: [kit],
			madeCount: '5',
			frozenCount: '6',
			date: '2026-01-02'
		});
		expect(listBatches(db, { includeVoided: true })).toHaveLength(0);
	});

	it('a blank or fractional made count is refused', async () => {
		const base = { recipe: recipeId, batches: '1', frozenCount: '0', date: '' };
		const blank = await post(newActions.default, { ...base, madeCount: '' });
		expect(blank.data.fields.madeCount).toBeTruthy();
		const frac = await post(newActions.default, { ...base, madeCount: '2.5' });
		expect(frac.data.fields.madeCount).toBeTruthy();
		const noRecipe = await post(newActions.default, { ...base, recipe: '', madeCount: '1' });
		expect(noRecipe.data.fields.recipe).toBeTruthy();
	});

	it('step 1 pre-selects the ?kit= kit', async () => {
		const [, second] = prep(2);
		const d = await loadAt(newLoad, `?recipe=${recipeId}&kit=${second}`);
		expect(d.values.recipe).toBe(recipeId);
		expect(d.values.kitIds).toEqual([second]);
		const r = d.recipes.find((x: any) => x.id === recipeId);
		expect(r.kits.map((k: any) => k.id)).toHaveLength(2);
		expect(r.kits[0].text).toMatch(/^1 batch, prepped [A-Z][a-z]+day$/);
		expect(r.yieldCount).toBe(12);
		expect(r.productName).toBe('Cookie');
	});

	it('with 2 one-batch kits and a multiplier of 2, both are pre-checked', async () => {
		bake(2);
		const kits = prep(2);
		const d = await loadAt(newLoad, `?recipe=${recipeId}`);
		expect(d.values.batches).toBe('2');
		expect(d.values.kitIds).toEqual(kits);
	});

	it('without a recipe nothing is chosen; a stale kit is ignored', async () => {
		const empty = await loadAt(newLoad, '');
		expect(empty.values).toMatchObject({ recipe: '', kitIds: [], frozenCount: '0' });
		expect(empty.values.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
		const stale = await loadAt(newLoad, `?recipe=${recipeId}&kit=nope`);
		expect(stale.values.kitIds).toEqual([]);
		expect(stale.values.batches).toBe('1');
	});

	it('an unusable ?batches= falls back to the last multiplier before pre-checking', async () => {
		bake(2);
		const kits = prep(2);
		for (const bad of ['abc', '0', '101', '1.5', '-1']) {
			const d = await loadAt(newLoad, `?recipe=${recipeId}&batches=${bad}`);
			expect(d.values.batches, bad).toBe('2');
			expect(d.values.kitIds, bad).toEqual(kits);
		}
		const one = await loadAt(newLoad, `?recipe=${recipeId}&batches=1`);
		expect(one.values.kitIds).toEqual([kits[0]]);
	});
});

describe('Record batch helpers', () => {
	const kits = [
		{ id: 'a', batches: 1 },
		{ id: 'b', batches: 1 },
		{ id: 'c', batches: 2 }
	];
	it('pre-checks the asked kit, else the oldest kits up to the multiplier', () => {
		expect(preCheckKits(kits, 1, ['b'])).toEqual(['b']);
		expect(preCheckKits(kits, 1)).toEqual(['a']);
		expect(preCheckKits(kits, 2)).toEqual(['a', 'b']);
		expect(preCheckKits(kits, 9)).toEqual(['a', 'b', 'c']);
		expect(preCheckKits(kits, 1, ['gone'])).toEqual(['a']);
		expect(preCheckKits([], 3)).toEqual([]);
	});

	it('previews cost per item and warnings for what the batch deducts', () => {
		const lines: BatchFormLine[] = [
			{
				kind: 'ingredient',
				itemId: 'f',
				itemName: 'Flour',
				qty: 500,
				unit: 'g',
				units: { dimension: 'mass', gramsPerMl: null, gramsPerEach: null, basePerBatch: null },
				onHandBase: 600,
				qtyBase: 500,
				per: 'batch',
				centsPerBase: 0.2,
				hasCost: true,
				inContainer: true
			},
			{
				kind: 'packaging',
				itemId: 'b',
				itemName: 'Bags',
				qty: 1,
				unit: 'each',
				units: { dimension: 'count', gramsPerMl: null, gramsPerEach: null, basePerBatch: null },
				onHandBase: 10,
				qtyBase: 1,
				per: 'item',
				centsPerBase: 5,
				hasCost: true,
				inContainer: false
			},
			{ kind: 'extra', costCents: 50, per: 'batch' }
		];
		const plain = batchPreview(lines, [], 2, 20);
		expect(plain.perItemCents).toBeCloseTo((2 * 500 * 0.2 + 20 * 5 + 100) / 20, 9);
		expect(plain.warnings).toEqual([
			'Short on Flour: need 1000 g, have 600 g',
			'Short on Bags: need 20 each, have 10 each'
		]);
		const withKit = batchPreview(lines, [{ id: 'k', batches: 2, costCents: 300 }], 2, 10);
		expect(withKit.perItemCents).toBeCloseTo((300 + 10 * 5 + 100) / 10, 9);
		expect(withKit.warnings).toEqual([]);
		expect(batchPreview(lines, [], 1, 0).perItemCents).toBeNull();
		expect(batchPreview(lines, [], 1, NaN)).toMatchObject({ perItemCents: null, warnings: [] });
	});
});

describe('/batches list', () => {
	it('shows live batches, and voided ones only with voided=1', async () => {
		const keep = bake();
		const gone = bake();
		await redirected(post(idActions.void, { reason: 'Oops' }, { id: gone }));
		const live = await loadAt(listLoad, '');
		expect(live.batches.map((b: any) => b.id)).toEqual([keep]);
		expect(live.batches[0]).toMatchObject({
			recipeName: 'Cookies',
			batchesText: '1 batch',
			madeText: 'made 12',
			frozenText: '',
			kit: false,
			costIncomplete: false
		});
		expect(live.batches[0].perItemText).toMatch(/^\$/);
		const all = await loadAt(listLoad, '?voided=1');
		expect(all.voided).toBe(true);
		expect(all.batches.map((b: any) => [b.id, b.voided])).toEqual([
			[gone, true],
			[keep, false]
		]);
	});
});

describe('/batches/[id]', () => {
	it('shows the snapshot and the saved toast text', async () => {
		const [kit] = prep(1);
		const id = recordBatch(db, {
			recipeId,
			batches: 1,
			kitIds: [kit],
			madeCount: 12,
			frozenCount: 3,
			occurredAt: Date.now(),
			userId: null
		});
		const d = await loadAt(idLoad, '?saved=1', { id });
		expect(d.saved).toBe(true);
		expect(d.batch.savedText).toBe('Batch recorded - 12 Cookie (3 frozen)');
		expect(d.batch.madeText).toBe('made 12');
		expect(d.batch.frozenText).toBe('3 frozen');
		expect(d.batch.lines[0]).toMatchObject({ name: 'Prep kit (1 batch)' });
		expect(d.batch.product).toMatchObject({ id: productId, name: 'Cookie' });
		expect(d.batch.addedText).toBe('Added 9 fresh, 3 frozen');
	});

	it('void without a reason is refused; with one it voids', async () => {
		const id = bake();
		const r = await post(idActions.void, { reason: '  ' }, { id });
		expect(r.status).toBe(400);
		expect(r.data.fields.reason).toBe('Enter a reason');
		expect(getBatch(db, id)!.voided).toBe(false);
		expect(await redirected(post(idActions.void, { reason: 'Test' }, { id }))).toBe(
			`/batches/${id}`
		);
		const d = await loadAt(idLoad, '', { id });
		expect(d.batch.voided).toBe(true);
		expect(d.batch.statusText).toBe('Voided');
	});

	it('a batch without a product says just Batch recorded', async () => {
		saveRecipe(
			db,
			{
				name: 'Plain',
				yieldCount: '6',
				productId: '',
				method: '',
				notes: '',
				containers: [],
				lines: [],
				extras: []
			} as unknown as RecipeDraft,
			undefined
		);
		const plain = (await loadAt(newLoad, '')).recipes.find((r: any) => r.name === 'Plain');
		const id = recordBatch(db, {
			recipeId: plain.id,
			batches: 1,
			kitIds: [],
			madeCount: 6,
			frozenCount: 0,
			occurredAt: Date.now(),
			userId: null
		});
		const d = await loadAt(idLoad, '', { id });
		expect(d.batch.savedText).toBe('Batch recorded');
		expect(d.batch.product).toBeNull();
	});

	it('an unknown batch is a 404', async () => {
		expect(() => loadAt(idLoad, '', { id: 'nope' })).toThrow(
			expect.objectContaining({ status: 404 })
		);
	});
});
