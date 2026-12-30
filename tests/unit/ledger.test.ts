import type { CoreDb } from '../../src/lib/core/db/types';
import { ValidationError } from '../../src/lib/core/errors';
import { updateSettings } from '../../src/lib/core/settings';
import { createItem, getItem, updateItem } from '../../src/lib/core/inventory/items';
import {
	avgCostAt,
	COST_BASIS_TYPES,
	listMovements,
	overrideAverageCost,
	recomputeAll,
	recordCount,
	recordDerivedMovement,
	recordOpening,
	recordPurchase,
	replayLedger,
	voidMovement,
	voidPurchases,
	type LedgerEntry
} from '../../src/lib/core/inventory/ledger';
import { openTestDb } from './helpers/db';

let seq = 0;
function entry(over: Partial<LedgerEntry> & Pick<LedgerEntry, 'type'>): LedgerEntry {
	seq++;
	return {
		id: `e${String(seq).padStart(3, '0')}`,
		qtyBase: 0,
		unitCostCents: null,
		countedBase: null,
		expenseLineId: null,
		makeLineId: null,
		packLineId: null,
		lotId: null,
		occurredAt: seq,
		createdAt: seq,
		...over
	};
}
const open = (qty: number, cost: number, over: Partial<LedgerEntry> = {}) =>
	entry({ type: 'opening', qtyBase: qty, unitCostCents: cost, ...over });
const adj = (qty: number) => entry({ type: 'adjustment', qtyBase: qty });
const cnt = (counted: number, delta = 0) =>
	entry({ type: 'adjustment', qtyBase: delta, countedBase: counted });
const ovr = (cost: number) => entry({ type: 'cost_override', unitCostCents: cost });

describe('replayLedger', () => {
	it('tracks on-hand and keeps avg through adjustments', () => {
		const s = replayLedger([open(1000, 0.2), adj(-400)], 3);
		expect(s.onHandBase).toBe(600);
		expect(s.avgCostCentsPerBase).toBe(0.2);
	});

	it('weights each purchase equally', () => {
		const entries = [open(1000, 0.2), adj(-400), open(400, 0.5)];
		const s3 = replayLedger(entries, 3);
		expect(s3.onHandBase).toBe(1000);
		expect(s3.avgCostCentsPerBase).toBeCloseTo(0.35);
		expect(replayLedger(entries, 1).avgCostCentsPerBase).toBe(0.5);
	});

	it('uses the last N purchases, newest first in costBasis', () => {
		const es = [open(1, 0.2), open(1, 0.5), open(1, 0.6), open(1, 0.7)];
		const s = replayLedger(es, 3);
		expect(s.avgCostCentsPerBase).toBeCloseTo(0.6);
		expect(s.costBasis.map((e) => e.unitCostCents)).toEqual([0.7, 0.6, 0.5]);
	});

	it('counts a cost override as the newest purchase', () => {
		const a = open(1, 0.2);
		const o = ovr(0.25);
		expect(replayLedger([a, o], 3).avgCostCentsPerBase).toBeCloseTo(0.225);
		expect(replayLedger([a, o, open(1, 0.5)], 3).avgCostCentsPerBase).toBeCloseTo(0.95 / 3);
	});

	it('skips cost-basis rows dated before basisFrom, keeping on hand', () => {
		const a = open(500, 2, { occurredAt: 10 });
		const zero = entry({ type: 'adjustment', countedBase: 0, occurredAt: 20 });
		const b = open(100, 3, { occurredAt: 30 });
		expect(replayLedger([a, zero, b], 3).avgCostCentsPerBase).toBeCloseTo(2.5);
		const s = replayLedger([a, zero, b], 3, 20);
		expect(s.avgCostCentsPerBase).toBe(3);
		expect(s.onHandBase).toBe(100);
		expect(s.costBasis).toEqual([b]);
		// Only the zeroing count resets on hand; the cut alone doesn't.
		expect(replayLedger([a, b], 3, 20).onHandBase).toBe(600);
	});

	it('gives 0 with no purchases', () => {
		const s = replayLedger([adj(5)], 3);
		expect(s.avgCostCentsPerBase).toBe(0);
		expect(s.costBasis).toEqual([]);
		expect(replayLedger([], 3).onHandBase).toBe(0);
	});

	it('is order independent and sorts by occurredAt first', () => {
		const a = open(1, 0.2);
		const b = open(1, 0.5);
		const c = open(1, 0.9);
		expect(replayLedger([c, a, b], 1)).toEqual(replayLedger([a, b, c], 1));
		const early = open(1, 0.1, { occurredAt: 0, createdAt: 99 });
		const s = replayLedger([a, b, early], 1);
		expect(s.avgCostCentsPerBase).toBe(0.5);
		expect(replayLedger([early, a, b], 3).costBasis.at(-1)).toBe(early);
	});

	it('a count sets on hand to the counted amount instead of adding its delta', () => {
		const s = replayLedger([open(1000, 0.2), cnt(300, -700)], 3);
		expect(s.onHandBase).toBe(300);
		// The stored delta is stale when an earlier row changes; the count still wins.
		expect(replayLedger([open(400, 0.2), cnt(300, -700)], 3).onHandBase).toBe(300);
		// Later rows add on top of the count.
		expect(replayLedger([open(1000, 0.2), cnt(300, -700), adj(-50)], 3).onHandBase).toBe(250);
	});

	it('a count is not a purchase and leaves the average alone', () => {
		const s = replayLedger([open(10, 0.2), cnt(500, 490)], 3);
		expect(s.avgCostCentsPerBase).toBe(0.2);
		expect(s.costBasis).toHaveLength(1);
	});

	it('breaks ties by createdAt then id', () => {
		const a = open(1, 0.1, { occurredAt: 5, createdAt: 5, id: 'b' });
		const b = open(1, 0.9, { occurredAt: 5, createdAt: 5, id: 'a' });
		expect(replayLedger([a, b], 1).avgCostCentsPerBase).toBe(0.1);
	});
});

let db: CoreDb;
let flourId: string;
let sugarId: string;
const mk = async (name: string) =>
	(await createItem(db, { name, kind: 'ingredient', dimension: 'mass', displayUnit: 'g' })).id;
const T = 1_700_000_000_000;
const day = 86_400_000;

beforeEach(async () => {
	db = await openTestDb();
	flourId = await mk('Flour');
	sugarId = await mk('Sugar');
});

describe('ledger writes', () => {
	it('recordOpening updates the cache', async () => {
		const m = await recordOpening(db, {
			itemId: flourId,
			qtyBase: 1000,
			unitCostCents: 0.2,
			occurredAt: T,
			userId: null
		});
		expect(m.type).toBe('opening');
		const item = (await getItem(db, flourId))!;
		expect(item.onHandBase).toBe(1000);
		expect(item.avgCostCentsPerBase).toBe(0.2);
	});

	it('validates opening input', async () => {
		const bad = (qtyBase: number, unitCostCents: number) => () =>
			recordOpening(db, { itemId: flourId, qtyBase, unitCostCents, occurredAt: T, userId: null });
		await expect(bad(0, 1)()).rejects.toThrow(ValidationError);
		await expect(bad(1, -1)()).rejects.toThrow(ValidationError);
		await expect(
			recordOpening(db, {
				itemId: 'nope',
				qtyBase: 1,
				unitCostCents: 1,
				occurredAt: T,
				userId: null
			})
		).rejects.toThrow(ValidationError);
	});

	it('voiding recomputes and requires a reason', async () => {
		const first = await recordOpening(db, {
			itemId: flourId,
			qtyBase: 1000,
			unitCostCents: 0.2,
			occurredAt: T,
			userId: null
		});
		await recordOpening(db, {
			itemId: flourId,
			qtyBase: 400,
			unitCostCents: 0.5,
			occurredAt: T + day,
			userId: null
		});
		await expect(voidMovement(db, first.id, '  ', T)).rejects.toThrow(ValidationError);
		await expect(voidMovement(db, first.id, '', T)).rejects.toThrow(ValidationError);
		let caught: unknown;
		try {
			await voidMovement(db, first.id, '', T);
		} catch (e) {
			caught = e;
		}
		expect((caught as ValidationError).fields.reason).toBeTruthy();
		await voidMovement(db, first.id, 'typo', T + 1);
		const item = (await getItem(db, flourId))!;
		expect(item.onHandBase).toBe(400);
		expect(item.avgCostCentsPerBase).toBe(0.5);
		await voidMovement(db, first.id, 'again', T + 2);
		expect(
			(await listMovements(db, flourId, { includeVoided: true })).find((m) => m.id === first.id)
		).toMatchObject({ voided: true, voidReason: 'typo' });
	});

	it('listMovements hides voided rows and sorts newest first', async () => {
		const a = await recordOpening(db, {
			itemId: flourId,
			qtyBase: 1,
			unitCostCents: 1,
			occurredAt: T,
			userId: null
		});
		const b = await recordOpening(db, {
			itemId: flourId,
			qtyBase: 1,
			unitCostCents: 1,
			occurredAt: T + day,
			userId: null
		});
		expect((await listMovements(db, flourId)).map((m) => m.id)).toEqual([b.id, a.id]);
		await voidMovement(db, b.id, 'oops', T);
		expect((await listMovements(db, flourId)).map((m) => m.id)).toEqual([a.id]);
		expect(await listMovements(db, flourId, { includeVoided: true })).toHaveLength(2);
	});

	describe('counts', () => {
		const seed = async (qty: number) =>
			await recordOpening(db, {
				itemId: flourId,
				qtyBase: qty,
				unitCostCents: 0.2,
				occurredAt: T,
				userId: null
			});

		it('keeps a count that equals what was expected, without an adjustment', async () => {
			await seed(600);
			const r = await recordCount(db, {
				occurredAt: T + day,
				userId: null,
				counts: [{ itemId: flourId, actualBase: 600, reason: 'count' }]
			});
			expect(r.adjusted).toBe(0);
			expect(
				(await listMovements(db, flourId)).map((m) => [m.qtyBase, m.countedBase])
			).toContainEqual([0, 600]);
		});

		it('adjusts down to zero', async () => {
			await seed(600);
			const r = await recordCount(db, {
				occurredAt: T + day,
				userId: 'u1',
				counts: [{ itemId: flourId, actualBase: 0, reason: 'spilled' }]
			});
			expect(r.adjusted).toBe(1);
			const m = (await listMovements(db, flourId))[0];
			expect(m).toMatchObject({
				type: 'adjustment',
				qtyBase: -600,
				unitCostCents: null,
				note: 'spilled',
				createdBy: 'u1'
			});
			expect((await getItem(db, flourId))!.onHandBase).toBe(0);
		});

		it('adjusts up from negative stock', async () => {
			await seed(100);
			await recordCount(db, {
				occurredAt: T + day,
				userId: null,
				counts: [{ itemId: flourId, actualBase: -100, reason: 'x' }]
			});
			await recordCount(db, {
				occurredAt: T + 2 * day,
				userId: null,
				counts: [{ itemId: flourId, actualBase: 50, reason: 'found' }]
			});
			expect((await listMovements(db, flourId))[0].qtyBase).toBe(150);
			expect((await getItem(db, flourId))!.onHandBase).toBe(50);
		});

		it('uses on-hand as of the count date', async () => {
			await seed(1000);
			await recordOpening(db, {
				itemId: flourId,
				qtyBase: 500,
				unitCostCents: 0.2,
				occurredAt: T + 10 * day,
				userId: null
			});
			await recordCount(db, {
				occurredAt: T + day,
				userId: null,
				counts: [{ itemId: flourId, actualBase: 900, reason: 'backdated' }]
			});
			expect((await listMovements(db, flourId)).find((m) => m.type === 'adjustment')!.qtyBase).toBe(
				-100
			);
			expect((await getItem(db, flourId))!.onHandBase).toBe(1400);
		});

		it('stores the counted amount and the delta at entry time', async () => {
			await seed(600);
			await recordCount(db, {
				occurredAt: T + day,
				userId: null,
				counts: [{ itemId: flourId, actualBase: 200, reason: 'count' }]
			});
			expect((await listMovements(db, flourId))[0]).toMatchObject({
				qtyBase: -400,
				countedBase: 200
			});
		});

		it('voiding a typo opening before a count keeps the counted amount', async () => {
			const lb = 453.59237;
			const typo = await seed(100 * lb);
			await recordCount(db, {
				occurredAt: T + day,
				userId: null,
				counts: [{ itemId: flourId, actualBase: 8 * lb, reason: 'count' }]
			});
			await voidMovement(db, typo.id, 'typo', T + 2 * day);
			expect((await getItem(db, flourId))!.onHandBase).toBeCloseTo(8 * lb);
		});

		it('a backdated opening before a count does not change on hand after it', async () => {
			await seed(600);
			await recordCount(db, {
				occurredAt: T + 5 * day,
				userId: null,
				counts: [{ itemId: flourId, actualBase: 250, reason: 'count' }]
			});
			await recordOpening(db, {
				itemId: flourId,
				qtyBase: 1000,
				unitCostCents: 0.2,
				occurredAt: T + 2 * day,
				userId: null
			});
			expect((await getItem(db, flourId))!.onHandBase).toBe(250);
		});

		it('voiding the count restores the pre-count quantity', async () => {
			await seed(600);
			await recordCount(db, {
				occurredAt: T + day,
				userId: null,
				counts: [{ itemId: flourId, actualBase: 250, reason: 'count' }]
			});
			const count = (await listMovements(db, flourId))[0];
			await voidMovement(db, count.id, 'wrong', T + 2 * day);
			expect((await getItem(db, flourId))!.onHandBase).toBe(600);
		});

		it('expected on hand for a new count respects an earlier count', async () => {
			await seed(600);
			await recordCount(db, {
				occurredAt: T + day,
				userId: null,
				counts: [{ itemId: flourId, actualBase: 250, reason: 'count' }]
			});
			const r = await recordCount(db, {
				occurredAt: T + 2 * day,
				userId: null,
				counts: [{ itemId: flourId, actualBase: 250, reason: 'count' }]
			});
			expect(r.adjusted).toBe(0);
		});

		it('is atomic and requires a reason when adjusting', async () => {
			await seed(100);
			await expect(
				recordCount(db, {
					occurredAt: T + day,
					userId: null,
					counts: [
						{ itemId: flourId, actualBase: 50, reason: 'ok' },
						{ itemId: flourId, actualBase: 10, reason: '' }
					]
				})
			).rejects.toThrow(ValidationError);
			expect(await listMovements(db, flourId)).toHaveLength(1);
			expect((await getItem(db, flourId))!.onHandBase).toBe(100);
		});
	});

	it('cost override replays in date order', async () => {
		await updateItem(db, flourId, {
			name: 'Flour',
			kind: 'ingredient',
			dimension: 'mass',
			displayUnit: 'g',
			costWindow: 1
		});
		await recordOpening(db, {
			itemId: flourId,
			qtyBase: 100,
			unitCostCents: 20,
			occurredAt: T + 2 * day,
			userId: null
		});
		// written later but dated earlier: must not be the newest purchase
		await overrideAverageCost(db, {
			itemId: flourId,
			unitCostCents: 90,
			occurredAt: T,
			userId: null
		});
		const item = (await getItem(db, flourId))!;
		expect(item.avgCostCentsPerBase).toBe(20);
		expect(item.onHandBase).toBe(100);
		// a later-dated override is the newest purchase
		await overrideAverageCost(db, {
			itemId: flourId,
			unitCostCents: 40,
			occurredAt: T + 5 * day,
			userId: null
		});
		expect((await getItem(db, flourId))!.avgCostCentsPerBase).toBe(40);
	});

	it('keeps insertion order for rows written in the same millisecond', async () => {
		await updateItem(db, flourId, {
			name: 'Flour',
			kind: 'ingredient',
			dimension: 'mass',
			displayUnit: 'g',
			costWindow: 1
		});
		const spy = vi.spyOn(Date, 'now').mockReturnValue(T);
		try {
			for (const cost of [10, 77]) {
				await recordOpening(db, {
					itemId: flourId,
					qtyBase: 1,
					unitCostCents: cost,
					occurredAt: T,
					userId: null
				});
			}
		} finally {
			spy.mockRestore();
		}
		const [newest, oldest] = await listMovements(db, flourId);
		expect(newest.createdAt).toBeGreaterThan(oldest.createdAt);
		expect((await getItem(db, flourId))!.avgCostCentsPerBase).toBe(77);
	});

	it('recordCount rejects a non-finite occurredAt', async () => {
		for (const bad of [NaN, Infinity]) {
			let caught: unknown;
			try {
				await recordCount(db, {
					occurredAt: bad,
					userId: null,
					counts: [{ itemId: flourId, actualBase: 1, reason: 'x' }]
				});
			} catch (e) {
				caught = e;
			}
			expect(caught).toBeInstanceOf(ValidationError);
			expect((caught as ValidationError).fields.occurredAt).toBe('Enter a valid date');
		}
	});

	it('recordCount ignores voided rows in the as-of on-hand', async () => {
		await recordOpening(db, {
			itemId: flourId,
			qtyBase: 600,
			unitCostCents: 0.2,
			occurredAt: T,
			userId: null
		});
		const extra = await recordOpening(db, {
			itemId: flourId,
			qtyBase: 400,
			unitCostCents: 0.2,
			occurredAt: T + 1,
			userId: null
		});
		await voidMovement(db, extra.id, 'typo', T + 2);
		const r = await recordCount(db, {
			occurredAt: T + day,
			userId: null,
			counts: [{ itemId: flourId, actualBase: 600, reason: 'count' }]
		});
		expect(r.adjusted).toBe(0);
		await recordCount(db, {
			occurredAt: T + day,
			userId: null,
			counts: [{ itemId: flourId, actualBase: 500, reason: 'count' }]
		});
		expect((await listMovements(db, flourId))[0].qtyBase).toBe(-100);
		expect((await getItem(db, flourId))!.onHandBase).toBe(500);
	});
});

describe('window', () => {
	const seedThree = async (id: string) => {
		for (const [i, c] of [0.2, 0.5, 0.9].entries())
			await recordOpening(db, {
				itemId: id,
				qtyBase: 10,
				unitCostCents: c,
				occurredAt: T + i * day,
				userId: null
			});
	};
	const base = {
		kind: 'ingredient',
		dimension: 'mass',
		displayUnit: 'g'
	} as const;

	it('item costWindow overrides the business setting and clearing restores it', async () => {
		await seedThree(flourId);
		expect((await getItem(db, flourId))!.avgCostCentsPerBase).toBeCloseTo(1.6 / 3);
		await updateItem(db, flourId, { ...base, name: 'Flour', costWindow: 1 });
		expect((await getItem(db, flourId))!.avgCostCentsPerBase).toBe(0.9);
		await updateItem(db, flourId, { ...base, name: 'Flour', costWindow: null });
		expect((await getItem(db, flourId))!.avgCostCentsPerBase).toBeCloseTo(1.6 / 3);
	});

	it('business costWindow change plus recomputeAll updates every item', async () => {
		await seedThree(flourId);
		await seedThree(sugarId);
		await updateSettings(db, {
			businessName: 'Test',
			currency: 'USD',
			timezone: 'UTC',
			autoLockMinutes: 5,
			costWindow: 1
		});
		await recomputeAll(db);
		expect((await getItem(db, flourId))!.avgCostCentsPerBase).toBe(0.9);
		expect((await getItem(db, sugarId))!.avgCostCentsPerBase).toBe(0.9);
	});
});

describe('purchases', () => {
	const buy = async (itemId: string, qtyBase: number, totalCents: number, lineId: string, at = T) =>
		await recordPurchase(db, {
			itemId,
			qtyBase,
			totalCents,
			occurredAt: at,
			userId: null,
			expenseLineId: lineId
		});

	it('recordPurchase stores unit cost from the total and feeds the average', async () => {
		const m = await buy(flourId, 1000, 250, 'line-1');
		expect(m).toMatchObject({ type: 'purchase', qtyBase: 1000, expenseLineId: 'line-1' });
		expect(m.unitCostCents).toBe(0.25);
		await buy(flourId, 500, 250, 'line-2', T + day);
		const item = (await getItem(db, flourId))!;
		expect(item.onHandBase).toBe(1500);
		expect(item.avgCostCentsPerBase).toBeCloseTo((0.25 + 0.5) / 2);
		expect((await listMovements(db, flourId))[0].expenseLineId).toBe('line-2');
	});

	it('voidMovement refuses a row that came from an expense', async () => {
		const m = await buy(flourId, 1000, 250, 'line-1');
		let caught: unknown;
		try {
			await voidMovement(db, m.id, 'typo', T);
		} catch (e) {
			caught = e;
		}
		expect((caught as ValidationError).fields.movement).toBe(
			'This came from an expense - void the expense instead'
		);
		expect((await getItem(db, flourId))!.onHandBase).toBe(1000);
	});

	it('voidPurchases voids the lines rows and recomputes each item', async () => {
		await buy(flourId, 1000, 200, 'line-1');
		await buy(flourId, 400, 200, 'line-2', T + day);
		await buy(sugarId, 300, 300, 'line-3');
		await expect(voidPurchases(db, ['line-2', 'line-3'], ' ', T)).rejects.toThrow(ValidationError);
		await voidPurchases(db, ['line-2', 'line-3'], 'wrong store', T + 2 * day);
		expect(await getItem(db, flourId)).toMatchObject({
			onHandBase: 1000,
			avgCostCentsPerBase: 0.2
		});
		expect(await getItem(db, sugarId)).toMatchObject({ onHandBase: 0, avgCostCentsPerBase: 0 });
		expect(
			(await listMovements(db, flourId, { includeVoided: true })).find(
				(m) => m.expenseLineId === 'line-2'
			)
		).toMatchObject({ voided: true, voidReason: 'wrong store' });
		await voidPurchases(db, [], 'nothing', T);
	});
});

describe('cost basis excludes derived rows', () => {
	it('a returned kit adds stock but does not move the average', () => {
		const ret = entry({ type: 'kit_return', qtyBase: 500, unitCostCents: 0.5 });
		const s = replayLedger([open(1000, 0.2), ret], 3);
		expect(s.onHandBase).toBe(1500);
		expect(s.avgCostCentsPerBase).toBe(0.2);
	});

	it('make, lot use and pack deductions do not move the average', () => {
		const rows = (['make', 'lot_use', 'pack'] as const).map((type) =>
			entry({ type, qtyBase: -100, unitCostCents: 0.9 })
		);
		const s = replayLedger([open(1000, 0.2), ...rows], 3);
		expect(s.onHandBase).toBe(700);
		expect(s.avgCostCentsPerBase).toBe(0.2);
	});

	it('lot_in rows feed the average of a made item', () => {
		const s = replayLedger(
			[
				entry({ type: 'lot_in', qtyBase: 10, unitCostCents: 2 }),
				entry({ type: 'lot_in', qtyBase: 10, unitCostCents: 4 }),
				entry({ type: 'lot_use', qtyBase: -5, unitCostCents: 9 })
			],
			3
		);
		expect(s.onHandBase).toBe(15);
		expect(s.avgCostCentsPerBase).toBe(3);
		expect(COST_BASIS_TYPES).toContain('lot_in');
	});

	it('avgCostAt sees only rows up to that date', async () => {
		for (const [d, c] of [
			[1, 0.2],
			[5, 0.4]
		])
			await recordPurchase(db, {
				itemId: flourId,
				qtyBase: 100,
				totalCents: 100 * c,
				occurredAt: T + d * day,
				userId: null,
				expenseLineId: `l${d}`
			});
		expect(await avgCostAt(db, flourId, T + 3 * day)).toBeCloseTo(0.2);
		expect(await avgCostAt(db, flourId, T + 6 * day)).toBeCloseTo(0.3);
	});

	it('recordDerivedMovement links lines and refuses basis types', async () => {
		const m = await recordDerivedMovement(db, {
			itemId: flourId,
			type: 'kit_return',
			qtyBase: 50,
			unitCostCents: 0.5,
			occurredAt: T,
			createdBy: null,
			makeLineId: 'ml1',
			lotId: 'lot1'
		});
		expect(m.makeLineId).toBe('ml1');
		expect(m.lotId).toBe('lot1');
		expect((await getItem(db, flourId))!.onHandBase).toBe(50);
		await expect(
			recordDerivedMovement(db, {
				itemId: flourId,
				type: 'purchase' as never,
				qtyBase: 1,
				unitCostCents: 1,
				occurredAt: T,
				createdBy: null
			})
		).rejects.toThrow();
	});

	it('recordDerivedMovement enforces the sign each type needs', async () => {
		const row =
			(
				type: 'make' | 'lot_in' | 'lot_use' | 'lot_adjust' | 'lot_out' | 'kit_return' | 'pack',
				qtyBase: number
			) =>
			() =>
				recordDerivedMovement(db, {
					itemId: flourId,
					type,
					qtyBase,
					unitCostCents: 0.5,
					occurredAt: T,
					createdBy: null
				});
		for (const t of ['make', 'lot_use', 'lot_out', 'pack'] as const) {
			await expect(row(t, 10)()).rejects.toThrow();
			await expect(row(t, 0)()).rejects.toThrow();
			await row(t, -10)();
		}
		for (const t of ['lot_in', 'kit_return'] as const) {
			await expect(row(t, -10)()).rejects.toThrow();
			await expect(row(t, 0)()).rejects.toThrow();
			await row(t, 10)();
		}
		await expect(row('lot_adjust', 0)()).rejects.toThrow();
		await row('lot_adjust', 3)();
		await row('lot_adjust', -3)();
	});

	it('voidMovement refuses rows that came from a make session, a pack or a lot', async () => {
		const derived = async (over: {
			type: 'make' | 'pack' | 'lot_in';
			qtyBase: number;
			makeLineId?: string;
			packLineId?: string;
			lotId?: string;
		}) =>
			await recordDerivedMovement(db, {
				itemId: flourId,
				unitCostCents: 0.5,
				occurredAt: T,
				createdBy: null,
				...over
			});
		const fieldOf = async (id: string) => {
			try {
				await voidMovement(db, id, 'typo', T);
			} catch (e) {
				return (e as ValidationError).fields.movement;
			}
			return expect.unreachable();
		};
		const makeRow = await derived({ type: 'make', qtyBase: -10, makeLineId: 'ml1' });
		const packRow = await derived({ type: 'pack', qtyBase: -10, packLineId: 'pl1' });
		const lotRow = await derived({ type: 'lot_in', qtyBase: 5, lotId: 'lot1' });
		expect(await fieldOf(makeRow.id)).toBe(
			'This came from a make session - void the session instead'
		);
		expect(await fieldOf(packRow.id)).toBe('This came from a pack - void the pack instead');
		expect(await fieldOf(lotRow.id)).toBe('This came from a lot - void the session or lot instead');
		expect((await getItem(db, flourId))!.onHandBase).toBe(-15);
		expect(await listMovements(db, flourId)).toHaveLength(3);
	});
});

describe('No cost', () => {
	const flourInput = {
		name: 'Flour',
		kind: 'ingredient' as const,
		dimension: 'mass' as const,
		displayUnit: 'g' as const
	};
	const buy = async () =>
		await recordOpening(db, {
			itemId: flourId,
			qtyBase: 1000,
			unitCostCents: 250,
			occurredAt: T,
			userId: null
		});

	it('a No cost item averages 0 after a purchase', async () => {
		await updateItem(db, flourId, { ...flourInput, noCost: true });
		await buy();
		expect((await getItem(db, flourId))!.avgCostCentsPerBase).toBe(0);
		expect(await avgCostAt(db, flourId, T + 1)).toBe(0);
		expect((await getItem(db, flourId))!.onHandBase).toBe(1000);
	});

	it('turning No cost off restores the average from purchases', async () => {
		await updateItem(db, flourId, { ...flourInput, noCost: true });
		await buy();
		await updateItem(db, flourId, { ...flourInput, noCost: false });
		expect((await getItem(db, flourId))!.avgCostCentsPerBase).toBe(250);
		expect(await avgCostAt(db, flourId, T + 1)).toBe(250);
	});
});
