import { beforeEach, describe, expect, it } from 'vitest';
import type { CoreDb } from '../../src/lib/core/db/types';
import { createItem } from '../../src/lib/core/inventory/items';
import { getRecipe, saveRecipe } from '../../src/lib/core/recipes/recipes';
import { createProduct } from '../../src/lib/core/products/products';
import { saveProductLines } from '../../src/lib/core/products/contents';
import { archiveEvent, createEvent } from '../../src/lib/core/events/events';
import { setMenuQty } from '../../src/lib/core/events/menu';
import { eventNeeds, upcomingEvents } from '../../src/lib/core/events/needs';
import { updateSettings } from '../../src/lib/core/settings';
import { ingDraft, recipeDraft, stageDraft } from './recipe-fixtures';
import { openTestDb } from './helpers/db';

let db: CoreDb;
let flour: string;
let bag: string;

beforeEach(async () => {
	db = await openTestDb();
	await updateSettings(db, { businessName: 'B', currency: 'USD', timezone: 'UTC' });
	flour = (
		await createItem(db, {
			name: 'Flour',
			kind: 'ingredient',
			dimension: 'mass',
			displayUnit: 'g'
		})
	).id;
	bag = (
		await createItem(db, {
			name: 'Bag',
			kind: 'packaging',
			dimension: 'count',
			displayUnit: 'each'
		})
	).id;
});

/** "Cookie": one cookie from a recipe making 6 a batch with 100 g flour, packed in one bag. */
async function cookieProduct(): Promise<string> {
	const r = await saveRecipe(
		db,
		recipeDraft({
			name: 'Sugar cookies',
			yieldCount: '6',
			stages: [stageDraft({ unit: 'count', countLabel: 'cookie' })],
			lines: [ingDraft(flour, { amount: '100' })]
		})
	);
	const cookie = (await getRecipe(db, r))!.stages.find((s) => s.outputItem)!.outputItem!.id;
	const p = await createProduct(db, {
		name: 'Cookie',
		priceCents: 300,
		taxable: false,
		forSale: true
	});
	await saveProductLines(db, p.id, [
		{ key: 'c', kind: 'content', itemId: cookie, amount: '1', unit: 'each' },
		{ key: 'p', kind: 'packaging', itemId: bag, amount: '1', unit: 'each' }
	]);
	return p.id;
}

describe('eventNeeds', () => {
	it('lists the ingredients and packaging for what the event is short', async () => {
		const p = await cookieProduct();
		const ev = await createEvent(db, { name: 'Saturday Market', date: '2026-12-13' });
		await setMenuQty(db, ev.id, p, 12);
		const needs = await eventNeeds(db, ev.id);
		expect(needs.get(flour)).toBe(200);
		expect(needs.get(bag)).toBe(12);
	});

	it('a menu product whose recipe has no batch size adds nothing', async () => {
		const r = await saveRecipe(
			db,
			recipeDraft({
				name: 'Dough',
				yieldCount: '1',
				stages: [stageDraft({ unit: 'mass', amountPerBatch: '' })],
				lines: [ingDraft(flour, { amount: '100' })]
			})
		);
		const dough = (await getRecipe(db, r))!.stages.find((s) => s.outputItem)!.outputItem!.id;
		const p = await createProduct(db, {
			name: 'Dough',
			priceCents: 300,
			taxable: false,
			forSale: true
		});
		await saveProductLines(db, p.id, [
			{ key: 'c', kind: 'content', itemId: dough, amount: '100', unit: 'g' }
		]);
		const ev = await createEvent(db, { name: 'Saturday Market', date: '2026-12-13' });
		await setMenuQty(db, ev.id, p.id, 3);
		expect((await eventNeeds(db, ev.id)).size).toBe(0);
	});
});

describe('upcomingEvents', () => {
	it('only counts events from today on that are not archived', async () => {
		await createEvent(db, { name: 'Saturday Market', date: '2026-12-13' });
		await createEvent(db, { name: 'Last week', date: '2026-11-30' });
		await archiveEvent(db, (await createEvent(db, { name: 'Called off', date: '2026-12-20' })).id);
		await createEvent(db, { name: 'Today fair', date: '2026-12-01' });
		expect((await upcomingEvents(db, '2026-12-01')).map((e) => e.name)).toEqual([
			'Today fair',
			'Saturday Market'
		]);
	});
});
