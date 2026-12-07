import { beforeEach, describe, expect, it } from 'vitest';
import { openDb, type AppDb } from '../../src/lib/server/db';
import { createItem } from '../../src/lib/server/inventory/items';
import { getRecipe, saveRecipe } from '../../src/lib/server/recipes/recipes';
import { createProduct } from '../../src/lib/server/products/products';
import { saveProductLines } from '../../src/lib/server/products/contents';
import { archiveEvent, createEvent } from '../../src/lib/server/events/events';
import { setMenuQty } from '../../src/lib/server/events/menu';
import { eventNeeds, upcomingEvents } from '../../src/lib/server/events/needs';
import { updateSettings } from '../../src/lib/server/settings';
import { ingDraft, recipeDraft, stageDraft } from './recipe-fixtures';

let db: AppDb;
let flour: string;
let bag: string;

beforeEach(() => {
	db = openDb(':memory:');
	updateSettings(db, { businessName: 'B', currency: 'USD', timezone: 'UTC' });
	flour = createItem(db, {
		name: 'Flour',
		kind: 'ingredient',
		dimension: 'mass',
		displayUnit: 'g'
	}).id;
	bag = createItem(db, {
		name: 'Bag',
		kind: 'packaging',
		dimension: 'count',
		displayUnit: 'each'
	}).id;
});

/** "Cookie": one cookie from a recipe making 6 a batch with 100 g flour, packed in one bag. */
function cookieProduct(): string {
	const r = saveRecipe(
		db,
		recipeDraft({
			name: 'Sugar cookies',
			yieldCount: '6',
			stages: [stageDraft({ unit: 'count', countLabel: 'cookie' })],
			lines: [ingDraft(flour, { amount: '100' })]
		})
	);
	const cookie = getRecipe(db, r)!.stages.find((s) => s.outputItem)!.outputItem!.id;
	const p = createProduct(db, { name: 'Cookie', priceCents: 300, taxable: false, forSale: true });
	saveProductLines(db, p.id, [
		{ key: 'c', kind: 'content', itemId: cookie, amount: '1', unit: 'each' },
		{ key: 'p', kind: 'packaging', itemId: bag, amount: '1', unit: 'each' }
	]);
	return p.id;
}

describe('eventNeeds', () => {
	it('lists the ingredients and packaging for what the event is short', () => {
		const p = cookieProduct();
		const ev = createEvent(db, { name: 'Saturday Market', date: '2026-12-13' });
		setMenuQty(db, ev.id, p, 12);
		const needs = eventNeeds(db, ev.id);
		expect(needs.get(flour)).toBe(200);
		expect(needs.get(bag)).toBe(12);
	});

	it('a menu product whose recipe has no batch size adds nothing', () => {
		const r = saveRecipe(
			db,
			recipeDraft({
				name: 'Dough',
				yieldCount: '1',
				stages: [stageDraft({ unit: 'mass', amountPerBatch: '' })],
				lines: [ingDraft(flour, { amount: '100' })]
			})
		);
		const dough = getRecipe(db, r)!.stages.find((s) => s.outputItem)!.outputItem!.id;
		const p = createProduct(db, { name: 'Dough', priceCents: 300, taxable: false, forSale: true });
		saveProductLines(db, p.id, [
			{ key: 'c', kind: 'content', itemId: dough, amount: '100', unit: 'g' }
		]);
		const ev = createEvent(db, { name: 'Saturday Market', date: '2026-12-13' });
		setMenuQty(db, ev.id, p.id, 3);
		expect(eventNeeds(db, ev.id).size).toBe(0);
	});
});

describe('upcomingEvents', () => {
	it('only counts events from today on that are not archived', () => {
		createEvent(db, { name: 'Saturday Market', date: '2026-12-13' });
		createEvent(db, { name: 'Last week', date: '2026-11-30' });
		archiveEvent(db, createEvent(db, { name: 'Called off', date: '2026-12-20' }).id);
		createEvent(db, { name: 'Today fair', date: '2026-12-01' });
		expect(upcomingEvents(db, '2026-12-01').map((e) => e.name)).toEqual([
			'Today fair',
			'Saturday Market'
		]);
	});
});
