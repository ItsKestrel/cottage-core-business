import { isRedirect } from '@sveltejs/kit';
import { createOwner } from '../../src/lib/server/users';
import { createItem } from '../../src/lib/core/inventory/items';
import { recordOpening } from '../../src/lib/core/inventory/ledger';
import { getRecipe, saveRecipe } from '../../src/lib/core/recipes/recipes';
import type { RecipeDraft } from '../../src/lib/recipe-draft';
import { ingDraft, recipeDraft } from './recipe-fixtures';

let db: AppDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import {
	actions as newActions,
	load as newLoad
} from '../../src/routes/(app)/recipes/new/+page.server';
import {
	actions as editActions,
	load as editLoad
} from '../../src/routes/(app)/recipes/[id]/edit/+page.server';
import {
	actions as detailActions,
	load as detailLoad
} from '../../src/routes/(app)/recipes/[id]/+page.server';
import { load as listLoad } from '../../src/routes/(app)/recipes/+page.server';
import { openDb, type AppDb } from '../../src/lib/server/db';

type Fn = (e: unknown) => Promise<any>;

let flour: string;
beforeEach(async () => {
	db = openDb(':memory:');
	await createOwner(db, {
		username: 'sam',
		displayName: 'Sam',
		password: 'password123',
		pin: '1234',
		businessName: 'Sam Bakes',
		currency: 'USD',
		timezone: 'UTC'
	});
	flour = (
		await createItem(db, {
			name: 'Flour',
			kind: 'ingredient',
			dimension: 'mass',
			displayUnit: 'g'
		})
	).id;
	await recordOpening(db, {
		itemId: flour,
		qtyBase: 2267.96,
		unitCostCents: 499 / 2267.96,
		occurredAt: Date.now() - 1000,
		userId: null
	});
});

const draft = (over: Partial<RecipeDraft> = {}): RecipeDraft =>
	recipeDraft({ lines: [ingDraft(flour, { key: 'a' })], ...over });

function post(fn: unknown, values: Record<string, string>, params: Record<string, string> = {}) {
	const fd = new FormData();
	for (const [k, v] of Object.entries(values)) fd.set(k, v);
	return (fn as Fn)({
		request: new Request('http://localhost/recipes/x', { method: 'POST', body: fd }),
		params,
		locals: { user: { id: 'u' } },
		url: new URL('http://localhost/recipes/x')
	});
}

async function redirected(p: Promise<unknown>): Promise<string> {
	try {
		const r = await p;
		throw new Error('expected a redirect, got ' + JSON.stringify(r));
	} catch (e) {
		if (!isRedirect(e)) throw e;
		expect(e.status).toBe(303);
		return e.location;
	}
}

const idFrom = (location: string) => /^\/recipes\/([0-9a-f-]{36})\?saved=1$/.exec(location)![1];

describe('new recipe action', () => {
	it('redirects a saved recipe to its page with saved=1', async () => {
		const location = await redirected(
			post(newActions.default, { recipeJson: JSON.stringify(draft()) })
		);
		const r = (await getRecipe(db, idFrom(location)))!;
		expect(r.name).toBe('Cookies');
		expect(r.lines).toHaveLength(1);
	});

	it('saves a unit with no conversion yet', async () => {
		const d = draft();
		d.lines = [{ ...(d.lines[0] as any), amount: '2', unit: 'cup' }];
		const location = await redirected(post(newActions.default, { recipeJson: JSON.stringify(d) }));
		const r = (await getRecipe(db, idFrom(location)))!;
		expect(r.warnings[0].message).toMatch(/^Flour: Add how much 1 cup weighs/);
	});

	it('refuses a missing name and echoes the draft back', async () => {
		const recipeJson = JSON.stringify(draft({ name: '' }));
		const r = await post(newActions.default, { recipeJson });
		expect(r.status).toBe(400);
		expect(r.data.fields.name).toBeTruthy();
		expect(r.data.recipeJson).toBe(recipeJson);
	});

	it('refuses broken JSON without throwing', async () => {
		const r = await post(newActions.default, { recipeJson: '{nope' });
		expect(r.status).toBe(400);
		expect(r.data.recipeJson).toBe('{nope');
	});

	it('loads items with their units and cost', async () => {
		const d = await (newLoad as unknown as Fn)({
			url: new URL('http://localhost/recipes/new'),
			cookies: { get: () => undefined }
		});
		const it = d.items.find((i: { id: string }) => i.id === flour);
		expect(it).toMatchObject({
			name: 'Flour',
			kind: 'ingredient',
			displayUnit: 'g',
			hasCost: true
		});
		expect(it.unitOptions[0].id).toBe('g');
		expect(it.unitOptions.some((u: { id: string }) => u.id === 'cup')).toBe(false);
		expect(d.allUnits.some((u: { id: string }) => u.id === 'cup')).toBe(true);
		expect(d.currency).toBe('USD');
	});
});

describe('edit recipe action', () => {
	it('loads the draft and saves over the recipe', async () => {
		const id = await saveRecipe(db, draft());
		const d = await (editLoad as unknown as Fn)({
			params: { id },
			cookies: { get: () => 'grouped' }
		});
		expect(d.draft.name).toBe('Cookies');
		expect(d.view).toBe('grouped');
		const location = await redirected(
			post(
				editActions.default,
				{ recipeJson: JSON.stringify({ ...d.draft, name: 'Big cookies' }) },
				{ id }
			)
		);
		expect(location).toBe(`/recipes/${id}?saved=1`);
		expect((await getRecipe(db, id))!.name).toBe('Big cookies');
	});

	it('404s for an unknown recipe', async () => {
		await expect(async () =>
			(editLoad as unknown as Fn)({ params: { id: 'nope' } })
		).rejects.toMatchObject({
			status: 404
		});
	});
});

describe('recipe page and list', () => {
	// The load returns groups; these tests read the rows flat.
	const list = async (query = '') => {
		const data = await (listLoad as unknown as Fn)({
			url: new URL('http://localhost/recipes' + query)
		});
		return { ...data, recipes: data.groups.flatMap((g: { recipes: unknown[] }) => g.recipes) };
	};

	it('archives and restores, and the list hides archived unless archived=1', async () => {
		const id = await saveRecipe(db, draft());
		await saveRecipe(db, draft({ name: 'Brownies' }));

		await post(detailActions.archive, {}, { id });
		expect((await getRecipe(db, id))!.archived).toBe(true);
		expect((await list()).recipes.map((r: { name: string }) => r.name)).toEqual(['Brownies']);
		const archived = (await list('?archived=1')).recipes.map((r: { name: string }) => r.name);
		expect(archived).toContain('Cookies');

		// An archived recipe's page still opens.
		const page = await (detailLoad as unknown as Fn)({
			params: { id },
			url: new URL('http://localhost/recipes/' + id)
		});
		expect(page.recipe.archived).toBe(true);

		await post(detailActions.restore, {}, { id });
		expect((await getRecipe(db, id))!.archived).toBe(false);
		expect((await list()).recipes.map((r: { name: string }) => r.name)).toEqual([
			'Brownies',
			'Cookies'
		]);
	});

	it('the recipe page loads its stages with their containers', async () => {
		const sugar = (
			await createItem(db, {
				name: 'Sugar',
				kind: 'ingredient',
				dimension: 'mass',
				displayUnit: 'g'
			})
		).id;
		const id = await saveRecipe(
			db,
			draft({
				containers: [{ key: 'c1', name: 'Dry mix', stage: 's1' }],
				lines: [
					ingDraft(sugar, { key: 'a', amount: '200' }),
					ingDraft(flour, { key: 'b', container: 'c1' })
				]
			})
		);
		const page = await (detailLoad as unknown as Fn)({
			params: { id },
			url: new URL('http://localhost/recipes/' + id)
		});
		const [stage] = page.stages;
		expect(stage.lines.map((l: { itemName: string }) => l.itemName)).toEqual(['Sugar']);
		expect(stage.lines[0].amountText).toContain('200');
		expect(stage.containers).toHaveLength(1);
		expect(stage.containers[0].name).toBe('Dry mix');
		expect(stage.containers[0].lines.map((l: { itemName: string }) => l.itemName)).toEqual([
			'Flour'
		]);
		expect(page.costIncompleteText).toBe("Cost incomplete - Sugar can't be costed yet");
	});

	it('list rows carry the cost per item and cost incomplete', async () => {
		await saveRecipe(db, draft());
		const r = (await list()).recipes[0];
		// 500 g * 499/2267.96 = 110.01 cents a batch, / 12 = 9.17 cents each.
		expect(r.perItemText).toBe('$0.09');
		expect(r.costIncomplete).toBe(false);
	});
});
