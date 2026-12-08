import { describe, expect, it } from 'vitest';
import type { AppDb } from '../../src/lib/server/db';
import { createEvent } from '../../src/lib/server/events/events';
import { setMenuQty } from '../../src/lib/server/events/menu';
import { eventNeeds } from '../../src/lib/server/events/needs';
import { shoppingWithPlans } from '../../src/lib/server/inventory/shopping';
import { orderNeeds } from '../../src/lib/server/orders/needs';
import { createOrder } from '../../src/lib/server/orders/orders';
import { saveProductLines } from '../../src/lib/server/products/contents';
import { createProduct } from '../../src/lib/server/products/products';
import { getRecipe } from '../../src/lib/server/recipes/recipes';
import { updateSettings } from '../../src/lib/server/settings';
import { recipeOf, variantKit, variantLine, type VariantKit } from './variant-fixtures';

/** Meringues: 12 a batch from 3 yolks and 6 whites, sold one at a time. */
function meringue(k: VariantKit): string {
	updateSettings(k.db, { businessName: 'B', currency: 'USD', timezone: 'UTC' });
	const r = recipeOf(
		k.db,
		[variantLine(k.yolk, '3', 'each'), variantLine(k.white, '6', 'each')],
		'Meringues'
	);
	const made = getRecipe(k.db, r)!.stages[0].outputItem!.id;
	const p = createProduct(k.db, {
		name: 'Meringue',
		priceCents: 300,
		taxable: false,
		forSale: true
	});
	saveProductLines(k.db, p.id, [
		{ key: 'c', kind: 'content', itemId: made, amount: '1', unit: 'each' }
	]);
	return p.id;
}

const event12 = (db: AppDb, productId: string) => {
	const ev = createEvent(db, { name: 'Saturday Market', date: '2026-12-13' });
	setMenuQty(db, ev.id, productId, 12);
	return ev.id;
};

describe('needs', () => {
	it('an order’s yolks and whites need the eggs once', () => {
		const k = variantKit();
		const p = meringue(k);
		const o = createOrder(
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
		).id;
		const needs = orderNeeds(k.db, o);
		expect(needs.ingredients.map((i) => [i.itemName, i.neededBase])).toEqual([['Egg', 6]]);
		expect(needs.warnings).toEqual([]);
	});

	it('an event’s make shares the parent', () => {
		const k = variantKit();
		const ev = event12(k.db, meringue(k));
		expect([...eventNeeds(k.db, ev)]).toEqual([[k.egg, 6]]);
	});

	it('the shopping list buys eggs, not yolks', () => {
		const k = variantKit({ eggs: 4 });
		event12(k.db, meringue(k));
		const { lines, forPlans } = shoppingWithPlans(k.db, '2026-12-07');
		expect(forPlans.map((l) => [l.itemName, l.shortBase])).toEqual([['Egg', 2]]);
		const names = [...lines.map((l) => l.item.name), ...forPlans.map((l) => l.itemName)];
		expect(names.some((n) => n.includes('yolk') || n.includes('white'))).toBe(false);
	});

	it('a variant needing its yield can’t be worked out for an order', () => {
		const k = variantKit();
		const p = meringue(k);
		k.db.run(`update item_variants set needs_yield = 1 where id = '${k.yolk}'`);
		const o = createOrder(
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
		).id;
		const needs = orderNeeds(k.db, o);
		expect(needs.warnings).toEqual(["Egg yolk: amount can't be worked out yet"]);
		expect(needs.ingredients.map((i) => [i.itemName, i.neededBase])).toEqual([['Egg', 6]]);
	});
});
