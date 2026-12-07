import { openDb, type AppDb } from '../../src/lib/server/db';
import { ValidationError } from '../../src/lib/server/errors';
import { updateSettings } from '../../src/lib/server/settings';
import { createItem, getItem, updateItem } from '../../src/lib/server/inventory/items';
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
} from '../../src/lib/server/inventory/ledger';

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

let db: AppDb;
let flourId: string;
let sugarId: string;
const mk = (name: string) =>
	createItem(db, { name, kind: 'ingredient', dimension: 'mass', displayUnit: 'g' }).id;
const T = 1_700_000_000_000;
const day = 86_400_000;

beforeEach(() => {
	db = openDb(':memory:');
	flourId = mk('Flour');
	sugarId = mk('Sugar');
});

describe('ledger writes', () => {
	it('recordOpening updates the cache', () => {
		const m = recordOpening(db, {
			itemId: flourId,
			qtyBase: 1000,
			unitCostCents: 0.2,
			occurredAt: T,
			userId: null
		});
		expect(m.type).toBe('opening');
		const item = getItem(db, flourId)!;
		expect(item.onHandBase).toBe(1000);
		expect(item.avgCostCentsPerBase).toBe(0.2);
	});

	it('validates opening input', () => {
		const bad = (qtyBase: number, unitCostCents: number) => () =>
			recordOpening(db, { itemId: flourId, qtyBase, unitCostCents, occurredAt: T, userId: null });
		expect(bad(0, 1)).toThrow(ValidationError);
		expect(bad(1, -1)).toThrow(ValidationError);
		expect(() =>
			recordOpening(db, {
				itemId: 'nope',
				qtyBase: 1,
				unitCostCents: 1,
				occurredAt: T,
				userId: null
			})
		).toThrow(ValidationError);
	});

	it('voiding recomputes and requires a reason', () => {
		const first = recordOpening(db, {
			itemId: flourId,
			qtyBase: 1000,
			unitCostCents: 0.2,
			occurredAt: T,
			userId: null
		});
		recordOpening(db, {
			itemId: flourId,
			qtyBase: 400,
			unitCostCents: 0.5,
			occurredAt: T + day,
			userId: null
		});
		expect(() => voidMovement(db, first.id, '  ', T)).toThrow(ValidationError);
		expect(() => voidMovement(db, first.id, '', T)).toThrow(ValidationError);
		let caught: unknown;
		try {
			voidMovement(db, first.id, '', T);
		} catch (e) {
			caught = e;
		}
		expect((caught as ValidationError).fields.reason).toBeTruthy();
		voidMovement(db, first.id, 'typo', T + 1);
		const item = getItem(db, flourId)!;
		expect(item.onHandBase).toBe(400);
		expect(item.avgCostCentsPerBase).toBe(0.5);
		voidMovement(db, first.id, 'again', T + 2);
		expect(
			listMovements(db, flourId, { includeVoided: true }).find((m) => m.id === first.id)
		).toMatchObject({ voided: true, voidReason: 'typo' });
	});

	it('listMovements hides voided rows and sorts newest first', () => {
		const a = recordOpening(db, {
			itemId: flourId,
			qtyBase: 1,
			unitCostCents: 1,
			occurredAt: T,
			userId: null
		});
		const b = recordOpening(db, {
			itemId: flourId,
			qtyBase: 1,
			unitCostCents: 1,
			occurredAt: T + day,
			userId: null
		});
		expect(listMovements(db, flourId).map((m) => m.id)).toEqual([b.id, a.id]);
		voidMovement(db, b.id, 'oops', T);
		expect(listMovements(db, flourId).map((m) => m.id)).toEqual([a.id]);
		expect(listMovements(db, flourId, { includeVoided: true })).toHaveLength(2);
	});

	describe('counts', () => {
		const seed = (qty: number) =>
			recordOpening(db, {
				itemId: flourId,
				qtyBase: qty,
				unitCostCents: 0.2,
				occurredAt: T,
				userId: null
			});

		it('inserts nothing when actual equals expected', () => {
			seed(600);
			const r = recordCount(db, {
				occurredAt: T + day,
				userId: null,
				counts: [{ itemId: flourId, actualBase: 600, reason: 'count' }]
			});
			expect(r.adjusted).toBe(0);
			expect(listMovements(db, flourId)).toHaveLength(1);
		});

		it('adjusts down to zero', () => {
			seed(600);
			const r = recordCount(db, {
				occurredAt: T + day,
				userId: 'u1',
				counts: [{ itemId: flourId, actualBase: 0, reason: 'spilled' }]
			});
			expect(r.adjusted).toBe(1);
			const m = listMovements(db, flourId)[0];
			expect(m).toMatchObject({
				type: 'adjustment',
				qtyBase: -600,
				unitCostCents: null,
				note: 'spilled',
				createdBy: 'u1'
			});
			expect(getItem(db, flourId)!.onHandBase).toBe(0);
		});

		it('adjusts up from negative stock', () => {
			seed(100);
			recordCount(db, {
				occurredAt: T + day,
				userId: null,
				counts: [{ itemId: flourId, actualBase: -100, reason: 'x' }]
			});
			recordCount(db, {
				occurredAt: T + 2 * day,
				userId: null,
				counts: [{ itemId: flourId, actualBase: 50, reason: 'found' }]
			});
			expect(listMovements(db, flourId)[0].qtyBase).toBe(150);
			expect(getItem(db, flourId)!.onHandBase).toBe(50);
		});

		it('uses on-hand as of the count date', () => {
			seed(1000);
			recordOpening(db, {
				itemId: flourId,
				qtyBase: 500,
				unitCostCents: 0.2,
				occurredAt: T + 10 * day,
				userId: null
			});
			recordCount(db, {
				occurredAt: T + day,
				userId: null,
				counts: [{ itemId: flourId, actualBase: 900, reason: 'backdated' }]
			});
			expect(listMovements(db, flourId).find((m) => m.type === 'adjustment')!.qtyBase).toBe(-100);
			expect(getItem(db, flourId)!.onHandBase).toBe(1400);
		});

		it('stores the counted amount and the delta at entry time', () => {
			seed(600);
			recordCount(db, {
				occurredAt: T + day,
				userId: null,
				counts: [{ itemId: flourId, actualBase: 200, reason: 'count' }]
			});
			expect(listMovements(db, flourId)[0]).toMatchObject({ qtyBase: -400, countedBase: 200 });
		});

		it('voiding a typo opening before a count keeps the counted amount', () => {
			const lb = 453.59237;
			const typo = seed(100 * lb);
			recordCount(db, {
				occurredAt: T + day,
				userId: null,
				counts: [{ itemId: flourId, actualBase: 8 * lb, reason: 'count' }]
			});
			voidMovement(db, typo.id, 'typo', T + 2 * day);
			expect(getItem(db, flourId)!.onHandBase).toBeCloseTo(8 * lb);
		});

		it('a backdated opening before a count does not change on hand after it', () => {
			seed(600);
			recordCount(db, {
				occurredAt: T + 5 * day,
				userId: null,
				counts: [{ itemId: flourId, actualBase: 250, reason: 'count' }]
			});
			recordOpening(db, {
				itemId: flourId,
				qtyBase: 1000,
				unitCostCents: 0.2,
				occurredAt: T + 2 * day,
				userId: null
			});
			expect(getItem(db, flourId)!.onHandBase).toBe(250);
		});

		it('voiding the count restores the pre-count quantity', () => {
			seed(600);
			recordCount(db, {
				occurredAt: T + day,
				userId: null,
				counts: [{ itemId: flourId, actualBase: 250, reason: 'count' }]
			});
			const count = listMovements(db, flourId)[0];
			voidMovement(db, count.id, 'wrong', T + 2 * day);
			expect(getItem(db, flourId)!.onHandBase).toBe(600);
		});

		it('expected on hand for a new count respects an earlier count', () => {
			seed(600);
			recordCount(db, {
				occurredAt: T + day,
				userId: null,
				counts: [{ itemId: flourId, actualBase: 250, reason: 'count' }]
			});
			const r = recordCount(db, {
				occurredAt: T + 2 * day,
				userId: null,
				counts: [{ itemId: flourId, actualBase: 250, reason: 'count' }]
			});
			expect(r.adjusted).toBe(0);
		});

		it('is atomic and requires a reason when adjusting', () => {
			seed(100);
			expect(() =>
				recordCount(db, {
					occurredAt: T + day,
					userId: null,
					counts: [
						{ itemId: flourId, actualBase: 50, reason: 'ok' },
						{ itemId: flourId, actualBase: 10, reason: '' }
					]
				})
			).toThrow(ValidationError);
			expect(listMovements(db, flourId)).toHaveLength(1);
			expect(getItem(db, flourId)!.onHandBase).toBe(100);
		});
	});

	it('cost override replays in date order', () => {
		updateItem(db, flourId, {
			name: 'Flour',
			kind: 'ingredient',
			dimension: 'mass',
			displayUnit: 'g',
			costWindow: 1
		});
		recordOpening(db, {
			itemId: flourId,
			qtyBase: 100,
			unitCostCents: 20,
			occurredAt: T + 2 * day,
			userId: null
		});
		// written later but dated earlier: must not be the newest purchase
		overrideAverageCost(db, { itemId: flourId, unitCostCents: 90, occurredAt: T, userId: null });
		const item = getItem(db, flourId)!;
		expect(item.avgCostCentsPerBase).toBe(20);
		expect(item.onHandBase).toBe(100);
		// a later-dated override is the newest purchase
		overrideAverageCost(db, {
			itemId: flourId,
			unitCostCents: 40,
			occurredAt: T + 5 * day,
			userId: null
		});
		expect(getItem(db, flourId)!.avgCostCentsPerBase).toBe(40);
	});

	it('keeps insertion order for rows written in the same millisecond', () => {
		updateItem(db, flourId, {
			name: 'Flour',
			kind: 'ingredient',
			dimension: 'mass',
			displayUnit: 'g',
			costWindow: 1
		});
		const spy = vi.spyOn(Date, 'now').mockReturnValue(T);
		try {
			for (const cost of [10, 77]) {
				recordOpening(db, {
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
		const [newest, oldest] = listMovements(db, flourId);
		expect(newest.createdAt).toBeGreaterThan(oldest.createdAt);
		expect(getItem(db, flourId)!.avgCostCentsPerBase).toBe(77);
	});

	it('recordCount rejects a non-finite occurredAt', () => {
		for (const bad of [NaN, Infinity]) {
			let caught: unknown;
			try {
				recordCount(db, {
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

	it('recordCount ignores voided rows in the as-of on-hand', () => {
		recordOpening(db, {
			itemId: flourId,
			qtyBase: 600,
			unitCostCents: 0.2,
			occurredAt: T,
			userId: null
		});
		const extra = recordOpening(db, {
			itemId: flourId,
			qtyBase: 400,
			unitCostCents: 0.2,
			occurredAt: T + 1,
			userId: null
		});
		voidMovement(db, extra.id, 'typo', T + 2);
		const r = recordCount(db, {
			occurredAt: T + day,
			userId: null,
			counts: [{ itemId: flourId, actualBase: 600, reason: 'count' }]
		});
		expect(r.adjusted).toBe(0);
		recordCount(db, {
			occurredAt: T + day,
			userId: null,
			counts: [{ itemId: flourId, actualBase: 500, reason: 'count' }]
		});
		expect(listMovements(db, flourId)[0].qtyBase).toBe(-100);
		expect(getItem(db, flourId)!.onHandBase).toBe(500);
	});
});

describe('window', () => {
	const seedThree = (id: string) => {
		[0.2, 0.5, 0.9].forEach((c, i) =>
			recordOpening(db, {
				itemId: id,
				qtyBase: 10,
				unitCostCents: c,
				occurredAt: T + i * day,
				userId: null
			})
		);
	};
	const base = {
		kind: 'ingredient',
		dimension: 'mass',
		displayUnit: 'g'
	} as const;

	it('item costWindow overrides the business setting and clearing restores it', () => {
		seedThree(flourId);
		expect(getItem(db, flourId)!.avgCostCentsPerBase).toBeCloseTo(1.6 / 3);
		updateItem(db, flourId, { ...base, name: 'Flour', costWindow: 1 });
		expect(getItem(db, flourId)!.avgCostCentsPerBase).toBe(0.9);
		updateItem(db, flourId, { ...base, name: 'Flour', costWindow: null });
		expect(getItem(db, flourId)!.avgCostCentsPerBase).toBeCloseTo(1.6 / 3);
	});

	it('business costWindow change plus recomputeAll updates every item', () => {
		seedThree(flourId);
		seedThree(sugarId);
		updateSettings(db, {
			businessName: 'Test',
			currency: 'USD',
			timezone: 'UTC',
			autoLockMinutes: 5,
			costWindow: 1
		});
		recomputeAll(db);
		expect(getItem(db, flourId)!.avgCostCentsPerBase).toBe(0.9);
		expect(getItem(db, sugarId)!.avgCostCentsPerBase).toBe(0.9);
	});
});

describe('purchases', () => {
	const buy = (itemId: string, qtyBase: number, totalCents: number, lineId: string, at = T) =>
		recordPurchase(db, {
			itemId,
			qtyBase,
			totalCents,
			occurredAt: at,
			userId: null,
			expenseLineId: lineId
		});

	it('recordPurchase stores unit cost from the total and feeds the average', () => {
		const m = buy(flourId, 1000, 250, 'line-1');
		expect(m).toMatchObject({ type: 'purchase', qtyBase: 1000, expenseLineId: 'line-1' });
		expect(m.unitCostCents).toBe(0.25);
		buy(flourId, 500, 250, 'line-2', T + day);
		const item = getItem(db, flourId)!;
		expect(item.onHandBase).toBe(1500);
		expect(item.avgCostCentsPerBase).toBeCloseTo((0.25 + 0.5) / 2);
		expect(listMovements(db, flourId)[0].expenseLineId).toBe('line-2');
	});

	it('voidMovement refuses a row that came from an expense', () => {
		const m = buy(flourId, 1000, 250, 'line-1');
		let caught: unknown;
		try {
			voidMovement(db, m.id, 'typo', T);
		} catch (e) {
			caught = e;
		}
		expect((caught as ValidationError).fields.movement).toBe(
			'This came from an expense - void the expense instead'
		);
		expect(getItem(db, flourId)!.onHandBase).toBe(1000);
	});

	it('voidPurchases voids the lines rows and recomputes each item', () => {
		buy(flourId, 1000, 200, 'line-1');
		buy(flourId, 400, 200, 'line-2', T + day);
		buy(sugarId, 300, 300, 'line-3');
		expect(() => voidPurchases(db, ['line-2', 'line-3'], ' ', T)).toThrow(ValidationError);
		voidPurchases(db, ['line-2', 'line-3'], 'wrong store', T + 2 * day);
		expect(getItem(db, flourId)).toMatchObject({ onHandBase: 1000, avgCostCentsPerBase: 0.2 });
		expect(getItem(db, sugarId)).toMatchObject({ onHandBase: 0, avgCostCentsPerBase: 0 });
		expect(
			listMovements(db, flourId, { includeVoided: true }).find((m) => m.expenseLineId === 'line-2')
		).toMatchObject({ voided: true, voidReason: 'wrong store' });
		voidPurchases(db, [], 'nothing', T);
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

	it('avgCostAt sees only rows up to that date', () => {
		for (const [d, c] of [
			[1, 0.2],
			[5, 0.4]
		])
			recordPurchase(db, {
				itemId: flourId,
				qtyBase: 100,
				totalCents: 100 * c,
				occurredAt: T + d * day,
				userId: null,
				expenseLineId: `l${d}`
			});
		expect(avgCostAt(db, flourId, T + 3 * day)).toBeCloseTo(0.2);
		expect(avgCostAt(db, flourId, T + 6 * day)).toBeCloseTo(0.3);
	});

	it('recordDerivedMovement links lines and refuses basis types', () => {
		const m = recordDerivedMovement(db, {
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
		expect(getItem(db, flourId)!.onHandBase).toBe(50);
		expect(() =>
			recordDerivedMovement(db, {
				itemId: flourId,
				type: 'purchase' as never,
				qtyBase: 1,
				unitCostCents: 1,
				occurredAt: T,
				createdBy: null
			})
		).toThrow();
	});

	it('recordDerivedMovement enforces the sign each type needs', () => {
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
			expect(row(t, 10)).toThrow();
			expect(row(t, 0)).toThrow();
			expect(row(t, -10)).not.toThrow();
		}
		for (const t of ['lot_in', 'kit_return'] as const) {
			expect(row(t, -10)).toThrow();
			expect(row(t, 0)).toThrow();
			expect(row(t, 10)).not.toThrow();
		}
		expect(row('lot_adjust', 0)).toThrow();
		expect(row('lot_adjust', 3)).not.toThrow();
		expect(row('lot_adjust', -3)).not.toThrow();
	});

	it('voidMovement refuses rows that came from a make session, a pack or a lot', () => {
		const derived = (over: {
			type: 'make' | 'pack' | 'lot_in';
			qtyBase: number;
			makeLineId?: string;
			packLineId?: string;
			lotId?: string;
		}) =>
			recordDerivedMovement(db, {
				itemId: flourId,
				unitCostCents: 0.5,
				occurredAt: T,
				createdBy: null,
				...over
			});
		const fieldOf = (id: string) => {
			try {
				voidMovement(db, id, 'typo', T);
			} catch (e) {
				return (e as ValidationError).fields.movement;
			}
			return expect.unreachable();
		};
		const makeRow = derived({ type: 'make', qtyBase: -10, makeLineId: 'ml1' });
		const packRow = derived({ type: 'pack', qtyBase: -10, packLineId: 'pl1' });
		const lotRow = derived({ type: 'lot_in', qtyBase: 5, lotId: 'lot1' });
		expect(fieldOf(makeRow.id)).toBe('This came from a make session - void the session instead');
		expect(fieldOf(packRow.id)).toBe('This came from a pack - void the pack instead');
		expect(fieldOf(lotRow.id)).toBe('This came from a lot - void the session or lot instead');
		expect(getItem(db, flourId)!.onHandBase).toBe(-15);
		expect(listMovements(db, flourId)).toHaveLength(3);
	});
});

describe('No cost', () => {
	const flourInput = {
		name: 'Flour',
		kind: 'ingredient' as const,
		dimension: 'mass' as const,
		displayUnit: 'g' as const
	};
	const buy = () =>
		recordOpening(db, {
			itemId: flourId,
			qtyBase: 1000,
			unitCostCents: 250,
			occurredAt: T,
			userId: null
		});

	it('a No cost item averages 0 after a purchase', () => {
		updateItem(db, flourId, { ...flourInput, noCost: true });
		buy();
		expect(getItem(db, flourId)!.avgCostCentsPerBase).toBe(0);
		expect(avgCostAt(db, flourId, T + 1)).toBe(0);
		expect(getItem(db, flourId)!.onHandBase).toBe(1000);
	});

	it('turning No cost off restores the average from purchases', () => {
		updateItem(db, flourId, { ...flourInput, noCost: true });
		buy();
		updateItem(db, flourId, { ...flourInput, noCost: false });
		expect(getItem(db, flourId)!.avgCostCentsPerBase).toBe(250);
		expect(avgCostAt(db, flourId, T + 1)).toBe(250);
	});
});
