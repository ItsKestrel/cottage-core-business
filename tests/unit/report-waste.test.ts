import { eq } from 'drizzle-orm';
import type { CoreDb } from '../../src/lib/core/db/types';
import { writeOffs } from '../../src/lib/core/db/schema';
import { updateSettings } from '../../src/lib/core/settings';
import { createProduct } from '../../src/lib/core/products/products';
import {
	addStockByHand,
	recordCount as recordProductCount
} from '../../src/lib/core/products/stock';
import { recordGiveaway } from '../../src/lib/core/selling/sales';
import { recordLeftovers, voidWriteOff } from '../../src/lib/core/selling/leftovers';
import { createEvent } from '../../src/lib/core/events/events';
import { createItem } from '../../src/lib/core/inventory/items';
import { recordCount, recordOpening } from '../../src/lib/core/inventory/ledger';
import { createLot, writeOffLot } from '../../src/lib/core/kitchen/lots';
import { wasteSummary } from '../../src/lib/core/reports/waste';
import { openTestDb } from './helpers/db';

let db: CoreDb;
const NOON = (d: string) => new Date(`${d}T12:00:00Z`).getTime();
const RANGE = { from: '2026-11-23', to: '2026-11-29' };

beforeEach(async () => {
	db = await openTestDb();
	await updateSettings(db, {
		businessName: 'B',
		currency: 'USD',
		timezone: 'UTC',
		taxMode: 'off',
		taxRateBps: 0
	});
});

async function cake() {
	return await createProduct(db, { name: 'Cake', priceCents: 1000, taxable: false, forSale: true });
}

async function giveaway(id: string, productId: string, eventId: string | null, day = '2026-11-25') {
	const [w] = await recordGiveaway(db, {
		id,
		occurredAt: NOON(day),
		eventId,
		lines: [{ productId, qty: 2 }],
		userId: null
	});
	await db
		.update(writeOffs)
		.set({ costCents: 300, retailCents: 2000 })
		.where(eq(writeOffs.id, w))
		.run();
	return w;
}

async function toss(productId: string, eventId: string | null = null) {
	await recordLeftovers(db, {
		id: crypto.randomUUID(),
		eventId,
		occurredAt: NOON('2026-11-25'),
		userId: null,
		entries: [{ productId, qty: 1, outcome: 'tossed', reason: 'Stale' }]
	});
	const row = (await db.select().from(writeOffs).where(eq(writeOffs.kind, 'tossed')).all()).at(-1)!;
	await db
		.update(writeOffs)
		.set({ costCents: 150, retailCents: 1000 })
		.where(eq(writeOffs.id, row.id))
		.run();
	return row.id;
}

describe('wasteSummary', () => {
	it('splits giveaways and tossed products with cost and retail', async () => {
		const p = await cake();
		await giveaway('g1', p.id, null);
		await toss(p.id);
		const s = await wasteSummary(db, RANGE);
		expect(s.givenAway).toEqual({ costCents: 300, retailCents: 2000, qty: 2 });
		expect(s.tossed).toEqual({ costCents: 150, retailCents: 1000, qty: 1 });
		expect(s.byProduct).toEqual([
			{
				productId: p.id,
				name: 'Cake',
				givenQty: 2,
				tossedQty: 1,
				costCents: 450,
				retailCents: 3000
			}
		]);
	});

	it('leaves out write-offs outside the range', async () => {
		await giveaway('g1', (await cake()).id, null, '2026-11-30');
		expect((await wasteSummary(db, RANGE)).givenAway.qty).toBe(0);
	});

	it('puts a write-off with no event under No event', async () => {
		const p = await cake();
		const ev = await createEvent(db, { name: 'Market', date: '2026-11-25', boothFeeCents: null });
		await giveaway('g1', p.id, ev.id);
		await giveaway('g2', p.id, null);
		const s = await wasteSummary(db, RANGE);
		expect(s.byEvent).toEqual([
			{ eventId: ev.id, name: 'Market', costCents: 300, retailCents: 2000 },
			{ eventId: null, name: 'No event', costCents: 300, retailCents: 2000 }
		]);
	});

	it('lists a tossed prep kit in lotsTossed', async () => {
		const dough = (
			await createItem(db, {
				name: 'Cookie dough',
				kind: 'made',
				dimension: 'batch',
				displayUnit: 'batch'
			})
		).id;
		const lotId = await createLot(db, {
			itemId: dough,
			sessionId: null,
			madeBase: 2,
			basePerBatch: 1,
			unitLabel: 'batch',
			unitCostCents: 400,
			location: 'fridge',
			kit: true,
			occurredAt: NOON('2026-11-24'),
			userId: null
		});
		await writeOffLot(db, lotId, {
			kind: 'tossed',
			reason: 'Mouldy',
			occurredAt: NOON('2026-11-25'),
			userId: null
		});
		const s = await wasteSummary(db, RANGE);
		expect(s.lotsTossed).toEqual([
			{ lotId, itemName: 'Cookie dough', kind: 'tossed', costCents: 800, occurredOn: '2026-11-25' }
		]);
		expect(s.tossed.costCents).toBe(800);
		expect(s.byProduct).toEqual([]);
	});

	it('lists tossed and given-away lots in date order', async () => {
		const dough = (
			await createItem(db, {
				name: 'Cookie dough',
				kind: 'made',
				dimension: 'batch',
				displayUnit: 'batch'
			})
		).id;
		const lot = async () =>
			await createLot(db, {
				itemId: dough,
				sessionId: null,
				madeBase: 1,
				basePerBatch: 1,
				unitLabel: 'batch',
				unitCostCents: 400,
				location: 'fridge',
				kit: false,
				occurredAt: NOON('2026-11-20'),
				userId: null
			});
		const later = await lot();
		const earlier = await lot();
		await writeOffLot(db, later, {
			kind: 'tossed',
			reason: 'Old',
			occurredAt: NOON('2026-11-27'),
			userId: null
		});
		await writeOffLot(db, earlier, {
			kind: 'given_away',
			reason: 'Gift',
			occurredAt: NOON('2026-11-24'),
			userId: null
		});
		expect(
			(await wasteSummary(db, RANGE)).lotsTossed.map((l) => [l.lotId, l.kind, l.occurredOn])
		).toEqual([
			[earlier, 'given_away', '2026-11-24'],
			[later, 'tossed', '2026-11-27']
		]);
	});

	it('excludes a voided write-off', async () => {
		const p = await cake();
		const id = await giveaway('g1', p.id, null);
		await voidWriteOff(db, id, 'Mistake', NOON('2026-11-26'));
		expect((await wasteSummary(db, RANGE)).givenAway.qty).toBe(0);
	});

	it('values an ingredient count down at average cost', async () => {
		const flour = (
			await createItem(db, {
				name: 'Flour',
				kind: 'ingredient',
				dimension: 'mass',
				displayUnit: 'g'
			})
		).id;
		await recordOpening(db, {
			itemId: flour,
			qtyBase: 1000,
			unitCostCents: 1,
			occurredAt: NOON('2026-11-01'),
			userId: null
		});
		await recordCount(db, {
			occurredAt: NOON('2026-11-25'),
			userId: null,
			counts: [{ itemId: flour, actualBase: 900, reason: 'Spilled' }]
		});
		expect((await wasteSummary(db, RANGE)).countAdjustments).toEqual({ costCents: -100, rows: 1 });
	});

	it('values a product count at its average cost', async () => {
		const p = await cake();
		await addStockByHand(db, {
			productId: p.id,
			qty: 5,
			unitCostCents: 200,
			frozen: false,
			occurredAt: NOON('2026-11-01'),
			userId: null
		});
		await recordProductCount(db, {
			productId: p.id,
			fresh: 3,
			frozen: 0,
			occurredAt: NOON('2026-11-25'),
			userId: null
		});
		expect((await wasteSummary(db, RANGE)).countAdjustments).toEqual({ costCents: -400, rows: 1 });
	});
});
