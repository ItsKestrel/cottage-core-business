import { openDb, type AppDb } from '../../src/lib/server/db';
import { updateSettings } from '../../src/lib/server/settings';
import { createEvent } from '../../src/lib/server/events/events';
import { listPaymentTypes } from '../../src/lib/server/selling/setup';
import { recordSale, setSaleEvent, voidSale } from '../../src/lib/server/selling/sales';
import {
	correctTill,
	setTill,
	tillFigures,
	tillKey,
	tillStates
} from '../../src/lib/server/selling/till';
import { tillView } from '../../src/lib/server/selling/till-view';
import { formatMoney } from '../../src/lib/money';
import { createOwner } from '../../src/lib/server/users';
import { tills } from '../../src/lib/server/db/schema';

const NOW = Date.UTC(2026, 11, 7, 18);
const DAY = '2026-12-07';
let db: AppDb;
let cash: string;
let card: string;
let fair: string;
let market: string;

beforeEach(() => {
	db = openDb(':memory:');
	updateSettings(db, { businessName: 'Bakes', currency: 'USD', timezone: 'UTC' });
	const pays = listPaymentTypes(db);
	cash = pays.find((p) => p.isCash)!.id;
	card = pays.find((p) => p.label === 'Card')!.id;
	fair = createEvent(db, { name: 'Fair', date: DAY }).id;
	market = createEvent(db, { name: 'Market', date: DAY }).id;
});

/** A sale of one untaxed "other" line, so its total is exactly `cents`. */
function sell(cents: number, over: { eventId?: string | null; pay?: string; at?: number } = {}) {
	return recordSale(db, {
		id: crypto.randomUUID(),
		occurredAt: over.at ?? NOW,
		eventId: over.eventId === undefined ? fair : over.eventId,
		paymentTypeId: over.pay ?? cash,
		saleDiscount: null,
		lines: [
			{ kind: 'other', description: 'Treat', amountCents: cents, taxable: false, discount: null }
		],
		userId: null
	});
}

const set = (
	field: 'start' | 'counted',
	cents: number | null,
	over: { eventId?: string | null; day?: string; at?: number; userId?: string | null } = {}
) =>
	setTill(db, {
		eventId: over.eventId === undefined ? fair : over.eventId,
		day: over.day ?? DAY,
		field,
		cents,
		at: over.at ?? NOW,
		userId: over.userId ?? null
	});

describe('till', () => {
	it('the expected figure is start plus live cash sales', () => {
		sell(1250);
		sell(2000);
		sell(999, { pay: card });
		set('start', 10000);
		expect(tillFigures(db, fair, DAY)).toMatchObject({
			startCents: 10000,
			cashSalesCents: 3250,
			expectedCents: 13250,
			countedCents: null,
			overShortCents: null
		});
		set('counted', 13000);
		expect(tillFigures(db, fair, DAY)).toMatchObject({ countedCents: 13000, overShortCents: -250 });
	});

	it('a voided sale or one moved to another event leaves the expected figure', () => {
		const a = sell(1000);
		const b = sell(500);
		sell(250);
		set('start', 0);
		voidSale(db, a.id, 'Mistake', NOW + 1);
		setSaleEvent(db, b.id, market);
		expect(tillFigures(db, fair, DAY)).toMatchObject({ cashSalesCents: 250, expectedCents: 250 });
		expect(tillFigures(db, market, DAY).cashSalesCents).toBe(500);
	});

	it('a day till counts only no-event sales of that business day', () => {
		updateSettings(db, { businessName: 'Bakes', currency: 'USD', timezone: 'America/Chicago' });
		sell(700, { eventId: null, at: Date.UTC(2026, 11, 7, 5, 30) }); // Dec 6 in Chicago
		sell(400, { eventId: null, at: Date.UTC(2026, 11, 7, 18) });
		sell(900, { at: Date.UTC(2026, 11, 7, 18) });
		expect(tillFigures(db, null, DAY).cashSalesCents).toBe(400);
		expect(tillFigures(db, null, '2026-12-06').cashSalesCents).toBe(700);
	});

	it('with no start, expected and over/short are unknown', () => {
		sell(1500);
		set('counted', 1500);
		expect(tillFigures(db, fair, DAY)).toMatchObject({
			startCents: null,
			cashSalesCents: 1500,
			expectedCents: null,
			countedCents: 1500,
			overShortCents: null
		});
	});

	it('an older value does not overwrite a newer one', () => {
		set('start', 500, { at: 2000 });
		set('start', 900, { at: 1000 });
		expect(tillFigures(db, fair, DAY).startCents).toBe(500);
		set('start', 700, { at: 3000 });
		expect(tillFigures(db, fair, DAY).startCents).toBe(700);
		expect(db.select().from(tills).all()).toHaveLength(1);
	});

	it('records who changed it last, only when the value changes', () => {
		set('start', 500, { at: 1000, userId: 'u1' });
		set('start', 500, { at: 2000, userId: 'u2' });
		expect(tillFigures(db, fair, DAY)).toMatchObject({ updatedBy: 'u1', updatedAt: 1000 });
	});

	it('rejects a bad amount, an unknown event and a bad day', () => {
		const msg = 'Enter an amount like 100 or 100.00';
		expect(() => set('start', -1)).toThrow(msg);
		expect(() => set('start', 1.5)).toThrow(msg);
		expect(() => set('start', 100_000_000)).toThrow(msg);
		expect(() => set('start', 100, { eventId: 'nope' })).toThrow('Event not found');
		expect(() => set('start', 100, { eventId: null, day: '12/07/2026' })).toThrow('Pick a day');
		expect(db.select().from(tills).all()).toHaveLength(0);
	});

	it('tillStates says which tills are started', () => {
		set('start', 100);
		set('counted', 100, { eventId: market });
		expect(tillStates(db, [fair, market], DAY)).toEqual([
			{ key: `event:${fair}`, started: true },
			{ key: `event:${market}`, started: false },
			{ key: `day:${DAY}`, started: false }
		]);
		expect(tillKey(null, DAY)).toBe(`day:${DAY}`);
	});

	const money = (c: number) => formatMoney(c, 'USD', 'en-US');
	const lines = () => tillView(db, fair, DAY, money).lines.map((l) => `${l.label} ${l.text}`);

	it('tillView shows the till in order', () => {
		sell(34250);
		set('start', 10000);
		set('counted', 43800);
		expect(lines()).toEqual([
			'Started with $100.00',
			'+ Cash sales $342.50',
			'Expected $442.50',
			'Counted $438.00',
			'Short −$4.50'
		]);
		expect(tillView(db, fair, DAY, money)).toMatchObject({
			note: null,
			startInput: '100.00',
			countedInput: '438.00'
		});
		set('counted', 44450, { at: NOW + 1 });
		expect(lines().at(-1)).toBe('Over +$2.00');
		set('counted', 44250, { at: NOW + 2 });
		expect(lines().at(-1)).toBe('Even $0.00');
	});

	it('tillView says when the starting cash is unknown', () => {
		sell(500);
		set('counted', 500);
		const v = tillView(db, fair, DAY, money);
		expect(v.lines.map((l) => `${l.label} ${l.text}`)).toEqual([
			'Started with —',
			'+ Cash sales $5.00',
			'Expected —',
			'Counted $5.00'
		]);
		expect(v).toMatchObject({ note: 'Starting cash not entered', startInput: '' });
	});

	it('correctTill clears a blank amount and records who', async () => {
		const sam = (
			await createOwner(db, {
				username: 'sam',
				displayName: 'Sam',
				password: 'password123',
				pin: '1234',
				businessName: 'Bakes',
				currency: 'USD',
				timezone: 'UTC'
			})
		).id;
		set('start', 10000);
		set('counted', 9000);
		correctTill(db, {
			eventId: fair,
			day: DAY,
			startCents: 10000,
			countedCents: null,
			userId: sam,
			now: NOW + 60_000
		});
		expect(tillFigures(db, fair, DAY)).toMatchObject({
			startCents: 10000,
			countedCents: null,
			updatedBy: sam
		});
		expect(tillView(db, fair, DAY, money).changedText).toBe('Changed by Sam · Dec 7, 6:01 PM');
	});

	it('a correction leaves the amount nobody changed', () => {
		// A count from a phone lands after the page was drawn; the owner corrects only the start.
		set('counted', 9000, { at: NOW });
		correctTill(db, {
			eventId: fair,
			day: DAY,
			startCents: 12000,
			userId: null,
			now: NOW + 60_000
		});
		expect(tillFigures(db, fair, DAY)).toMatchObject({ startCents: 12000, countedCents: 9000 });
		// A count entered on a phone before the correction, synced after it, still counts.
		set('counted', 9500, { at: NOW + 30_000 });
		expect(tillFigures(db, fair, DAY).countedCents).toBe(9500);
	});
});
