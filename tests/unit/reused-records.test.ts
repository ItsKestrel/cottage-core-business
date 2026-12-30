// Work done elsewhere may make a record that is already here under the same name. The one here is
// used, and the action says so.
import type { CoreDb } from '../../src/lib/core/db/types';
import { newScope, runInScope, type MadeIds } from '../../src/lib/core/action-scope';
import { findOrCreatePayee } from '../../src/lib/core/expenses/payees';
import { createItem } from '../../src/lib/core/inventory/items';
import { findOrCreateCustomer } from '../../src/lib/core/orders/customers';
import { addRecipeCategory } from '../../src/lib/core/recipes/categories';
import { getRecipe, saveRecipe } from '../../src/lib/core/recipes/recipes';
import { ingDraft, recipeDraft } from './recipe-fixtures';
import { openTestDb } from './helpers/db';

const X = '00000000-0000-4000-8000-0000000000aa';
const Y = '00000000-0000-4000-8000-0000000000bb';
let db: CoreDb;
beforeEach(async () => {
	db = await openTestDb();
});

async function given<T>(ids: MadeIds, fn: () => Promise<T>) {
	const scope = newScope({ now: 5, replay: true, given: ids });
	return { result: await runInScope(scope, fn), reused: scope.reused };
}

it('a customer already here is used in place of the one asked for', async () => {
	const robin = await findOrCreateCustomer(db, { name: 'Robin' });
	const r = await given({ 'customer:robin': [X] }, () =>
		findOrCreateCustomer(db, { name: ' ROBIN ' })
	);
	expect(r.result.id).toBe(robin.id);
	expect(r.reused).toEqual([{ from: X, to: robin.id }]);
});

it('so is a payee', async () => {
	const mill = await findOrCreatePayee(db, 'Mill');
	const r = await given({ 'payee:mill': [X] }, () => findOrCreatePayee(db, 'mill'));
	expect(r.reused).toEqual([{ from: X, to: mill.id }]);
});

it('a recipe uses the ingredient and category already here, and its other new item keeps its id', async () => {
	const oats = await createItem(db, {
		name: 'Oats',
		kind: 'ingredient',
		dimension: 'mass',
		displayUnit: 'g'
	});
	const bread = await addRecipeCategory(db, 'Bread');
	const draft = recipeDraft();
	const line = (name: string) =>
		ingDraft('', { newItem: { name, buyAs: 'mass' }, amount: '5', unit: 'g' });
	const r = await given(
		{ 'item:oats': [X], 'item:rye': [Y], 'recipe-category:bread': [X.replace('aa', 'cc')] },
		() =>
			saveRecipe(db, {
				...draft,
				name: 'Loaf',
				newCategory: 'Bread',
				lines: [line('Oats'), line('Rye')]
			})
	);
	const saved = (await getRecipe(db, r.result))!;
	const used = saved.lines.map((l) => (l.kind === 'extra' ? null : l.itemId));
	expect(used).toEqual([oats.id, Y]);
	expect(r.reused).toEqual(
		expect.arrayContaining([
			{ from: X, to: oats.id },
			{ from: X.replace('aa', 'cc'), to: bread.id }
		])
	);
});
