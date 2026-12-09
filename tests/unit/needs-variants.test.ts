import { describe, expect, it } from 'vitest';
import type { CoreDb } from '../../src/lib/core/db/types';
import { createEvent } from '../../src/lib/core/events/events';
import { setMenuQty } from '../../src/lib/core/events/menu';
import { eventNeeds } from '../../src/lib/core/events/needs';
import { shoppingWithPlans } from '../../src/lib/core/inventory/shopping';
import { orderNeeds } from '../../src/lib/core/orders/needs';
import { createOrder } from '../../src/lib/core/orders/orders';
import { saveProductLines } from '../../src/lib/core/products/contents';
import { createProduct } from '../../src/lib/core/products/products';
import { getRecipe } from '../../src/lib/core/recipes/recipes';
import { updateSettings } from '../../src/lib/core/settings';
import { recipeOf, variantKit, variantLine, type VariantKit } from './variant-fixtures';

/** Meringues: 12 a batch from 3 yolks and 6 whites, sold one at a time. */
async function meringue(k: VariantKit): Promise<string> {
	await updateSettings(k.db, { businessName: 'B', currency: 'USD', timezone: 'UTC' });
	const r = await recipeOf(
		k.db,
		[variantLine(k.yolk, '3', 'each'), variantLine(k.white, '6', 'each')],
		'Meringues'
	);
	const made = (await getRecipe(k.db, r))!.stages[0].outputItem!.id;
	const p = await createProduct(k.db, {
		name: 'Meringue',
		priceCents: 300,
		taxable: false,
		forSale: true
	});
	await saveProductLines(k.db, p.id, [
		{ key: 'c', kind: 'content', itemId: made, amount: '1', unit: 'each' }
	]);
	return p.id;
}

const event12 = async (db: CoreDb, productId: string) => {
	const ev = await createEvent(db, { name: 'Saturday Market', date: '2026-12-13' });
	await setMenuQty(db, ev.id, productId, 12);
	return ev.id;
};

describe('needs', () => {
	it('an order’s yolks and whites need the eggs once', async () => {
		const k = await variantKit();
		const p = await meringue(k);
		const o = (
			await createOrder(
				k.db,
				{
					customer: { name: 'Jane Doe' },
					dueDate: '2026-12-13',
					fulfilment: 'pickup',
					discount: null,
					taxRateOverrideBps: null,
					lines: [{ kind: 'product', productId: p, qty: 12, discount: null }]
				},
				null,
				Date.UTC(2026, 11, 7, 12)
			)
		).id;
		const needs = await orderNeeds(k.db, o);
		expect(needs.ingredients.map((i) => [i.itemName, i.neededBase])).toEqual([['Egg', 6]]);
		expect(needs.warnings).toEqual([]);
	});

	it('an event’s make shares the parent', async () => {
		const k = await variantKit();
		const ev = await event12(k.db, await meringue(k));
		expect([...(await eventNeeds(k.db, ev))]).toEqual([[k.egg, 6]]);
	});

	it('the shopping list buys eggs, not yolks', async () => {
		const k = await variantKit({ eggs: 4 });
		await event12(k.db, await meringue(k));
		const { lines, forPlans } = await shoppingWithPlans(k.db, '2026-12-07');
		expect(forPlans.map((l) => [l.itemName, l.shortBase])).toEqual([['Egg', 2]]);
		const names = [...lines.map((l) => l.item.name), ...forPlans.map((l) => l.itemName)];
		expect(names.some((n) => n.includes('yolk') || n.includes('white'))).toBe(false);
	});

	it('a variant needing its yield can’t be worked out for an order', async () => {
		const k = await variantKit();
		const p = await meringue(k);
		await k.db.run(`update item_variants set needs_yield = 1 where id = '${k.yolk}'`);
		const o = (
			await createOrder(
				k.db,
				{
					customer: { name: 'Jane Doe' },
					dueDate: '2026-12-13',
					fulfilment: 'pickup',
					discount: null,
					taxRateOverrideBps: null,
					lines: [{ kind: 'product', productId: p, qty: 12, discount: null }]
				},
				null,
				Date.UTC(2026, 11, 7, 12)
			)
		).id;
		const needs = await orderNeeds(k.db, o);
		expect(needs.warnings).toEqual(["Egg yolk: amount can't be worked out yet"]);
		expect(needs.ingredients.map((i) => [i.itemName, i.neededBase])).toEqual([['Egg', 6]]);
	});
});
