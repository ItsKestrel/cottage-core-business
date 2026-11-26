import { isRedirect } from '@sveltejs/kit';
import { openDb, type AppDb } from '../../src/lib/server/db';
import { createOwner } from '../../src/lib/server/users';
import { createItem } from '../../src/lib/server/inventory/items';
import { recordOpening } from '../../src/lib/server/inventory/ledger';
import { saveRecipe } from '../../src/lib/server/recipes/recipes';
import { getKit, listKits, markPrepped } from '../../src/lib/server/kitchen/prep';
import type { RecipeDraft } from '../../src/lib/recipe-draft';

let db: AppDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { load as listLoad } from '../../src/routes/(app)/prep/+page.server';
import {
	actions as newActions,
	load as newLoad
} from '../../src/routes/(app)/prep/new/+page.server';
import {
	actions as idActions,
	load as idLoad
} from '../../src/routes/(app)/prep/[id]/+page.server';

type Fn = (e: unknown) => Promise<any>;

let recipeId: string;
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
	const draft: RecipeDraft = {
		name: 'Cookies',
		yieldCount: '12',
		productId: '',
		method: '',
		notes: '',
		containers: [{ key: 'c1', name: 'Dry mix' }],
		lines: [
			{ key: 'l1', kind: 'ingredient', itemId: flourId, amount: '500', unit: 'g', container: 'c1' }
		],
		extras: []
	} as unknown as RecipeDraft;
	recipeId = saveRecipe(db, draft);
	saveRecipe(db, { ...draft, name: 'Plain', containers: [], lines: [] } as unknown as RecipeDraft);
});

function post(fn: unknown, values: Record<string, string>, params: Record<string, string> = {}) {
	const fd = new FormData();
	for (const [k, v] of Object.entries(values)) fd.set(k, v);
	return (fn as Fn)({
		request: new Request('http://localhost/prep/x', { method: 'POST', body: fd }),
		params,
		locals: { user: { id: 'u' } },
		url: new URL('http://localhost/prep/new')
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

describe('/prep/new', () => {
	it('prepping 2 separate batches redirects with the count', async () => {
		expect(await redirected(post(newActions.default, { recipe: recipeId, batches: '2' }))).toBe(
			'/prep?prepped=2'
		);
		expect(listKits(db, { status: 'waiting' })).toHaveLength(2);
	});

	it('a combined prep makes one kit', async () => {
		await redirected(post(newActions.default, { recipe: recipeId, batches: '3', combined: 'on' }));
		const kits = listKits(db, { status: 'waiting' });
		expect(kits).toHaveLength(1);
		expect(kits[0].batches).toBe(3);
	});

	it('zero batches is refused and keeps the values', async () => {
		const r = await post(newActions.default, { recipe: recipeId, batches: '0', combined: 'on' });
		expect(r.status).toBe(400);
		expect(r.data.fields.batches).toMatch(/whole number/);
		expect(r.data.values).toMatchObject({ recipe: recipeId, batches: '0', combined: true });
		expect(listKits(db)).toHaveLength(0);
	});

	it('no recipe chosen is refused', async () => {
		const r = await post(newActions.default, { recipe: '', batches: '1' });
		expect(r.status).toBe(400);
		expect(r.data.fields.recipe).toBe('Choose a recipe');
	});

	it('load lists recipes with and without containers and builds the sheet from the URL', async () => {
		const empty = await loadAt(newLoad, '');
		expect(empty.sheet).toBeNull();
		expect(empty.recipes.map((r: any) => [r.name, r.canPrep])).toEqual([
			['Cookies', true],
			['Plain', false]
		]);
		const d = await loadAt(newLoad, `?recipe=${recipeId}&batches=2&combined=1`);
		expect(d.values).toMatchObject({ recipe: recipeId, batches: '2', combined: true });
		expect(d.sheet.sets.map((s: any) => s.label)).toEqual(['All 2 batches']);
		const bad = await loadAt(newLoad, `?recipe=${recipeId}&batches=0`);
		expect(bad.sheet).toBeNull();
		expect(bad.fields.batches).toBeTruthy();
	});
});

describe('/prep list', () => {
	it('hides closed kits unless done=1', async () => {
		const [a, b] = markPrepped(db, {
			recipeId,
			batches: 2,
			combined: false,
			occurredAt: Date.now(),
			userId: null
		});
		await redirected(post(idActions.return, {}, { id: b }));
		const open = await loadAt(listLoad, '');
		expect(open.kits.map((k: any) => k.id)).toEqual([a]);
		expect(open.kits[0]).toMatchObject({ recipeName: 'Cookies', batchesText: '1 batch' });
		const done = await loadAt(listLoad, '?done=1');
		expect(done.kits.map((k: any) => [k.id, k.statusText])).toEqual([[b, 'Returned']]);
	});
});

describe('/prep/[id]', () => {
	const prepOne = () =>
		markPrepped(db, {
			recipeId,
			batches: 1,
			combined: false,
			occurredAt: Date.now(),
			userId: null
		})[0];

	it('shows the kit snapshot', async () => {
		const id = prepOne();
		const d = await loadAt(idLoad, '', { id });
		expect(d.kit.recipeName).toBe('Cookies');
		expect(d.kit.waiting).toBe(true);
		expect(d.kit.containers[0].lines[0].text).toBe('500 g Flour');
	});

	it('return, toss and void close the kit and redirect', async () => {
		const [a, b, c] = markPrepped(db, {
			recipeId,
			batches: 3,
			combined: false,
			occurredAt: Date.now(),
			userId: null
		});
		expect(await redirected(post(idActions.return, {}, { id: a }))).toBe('/prep');
		expect(await redirected(post(idActions.toss, { reason: 'Dropped' }, { id: b }))).toBe('/prep');
		expect(await redirected(post(idActions.void, { reason: 'Mistake' }, { id: c }))).toBe('/prep');
		expect(getKit(db, a)!.status).toBe('returned');
		expect(getKit(db, b)!.status).toBe('tossed');
		expect(getKit(db, c)!.voided).toBe(true);
	});

	it('a returned or tossed kit can be undone and stays on its page, waiting', async () => {
		const [a, b] = markPrepped(db, {
			recipeId,
			batches: 2,
			combined: false,
			occurredAt: Date.now(),
			userId: null
		});
		await redirected(post(idActions.return, {}, { id: a }));
		await redirected(post(idActions.toss, {}, { id: b }));
		expect((await loadAt(idLoad, '', { id: a })).kit.undo).toBe('Undo return');
		expect((await loadAt(idLoad, '', { id: b })).kit.undo).toBe('Undo toss');
		const refused = await post(idActions.undo, { reason: '' }, { id: b });
		expect(refused.status).toBe(400);
		expect(refused.data).toMatchObject({ action: 'undo', fields: { reason: 'Enter a reason' } });
		for (const id of [a, b])
			expect(await redirected(post(idActions.undo, { reason: 'Mistake' }, { id }))).toBe(
				`/prep/${id}`
			);
		const d = await loadAt(idLoad, '', { id: b });
		expect(d.kit).toMatchObject({ statusText: 'Waiting', waiting: true, undo: null });
	});

	it('toss works without a reason', async () => {
		const id = prepOne();
		expect(await redirected(post(idActions.toss, { reason: '' }, { id }))).toBe('/prep');
	});

	it('void without a reason is refused and the kit stays waiting', async () => {
		const id = prepOne();
		const r = await post(idActions.void, { reason: ' ' }, { id });
		expect(r.status).toBe(400);
		expect(r.data.fields.reason).toBeTruthy();
		expect(r.data.action).toBe('void');
		expect(getKit(db, id)!.status).toBe('waiting');
	});

	it('a closed kit refuses another action inline', async () => {
		const id = prepOne();
		await redirected(post(idActions.return, {}, { id }));
		const r = await post(idActions.return, {}, { id });
		expect(r.status).toBe(400);
		expect(r.data.fields.kit).toBe('Only a waiting kit can be returned');
	});

	it('an unknown kit is a 404', async () => {
		expect(() => loadAt(idLoad, '', { id: 'nope' })).toThrow(
			expect.objectContaining({ status: 404 })
		);
	});
});
