import { updateSettings } from '../../src/lib/core/settings';
import { createEvent } from '../../src/lib/core/events/events';
import { listPaymentTypes } from '../../src/lib/core/selling/setup';
import { recordSale, setSaleEvent, voidSale } from '../../src/lib/core/selling/sales';
import {
	correctTill,
	setTill,
	tillFigures,
	tillKey,
	tillStates
} from '../../src/lib/core/selling/till';
import { tillView } from '../../src/lib/core/selling/till-view';
import { formatMoney } from '../../src/lib/money';
import { createOwner } from '../../src/lib/server/users';
import { tills } from '../../src/lib/core/db/schema';
import { openDb, type AppDb } from '../../src/lib/server/db';

const NOW = Date.UTC(2026, 11, 7, 18);
const DAY = '2026-12-07';
let db: AppDb;
let cash: string;
let card: string;
let fair: string;
let market: string;

beforeEach(async () => {
	db = openDb(':memory:');
	await updateSettings(db, { businessName: 'Bakes', currency: 'USD', timezone: 'UTC' });
	const pays = await listPaymentTypes(db);
	cash = pays.find((p) => p.isCash)!.id;
	card = pays.find((p) => p.label === 'Card')!.id;
	fair = (await createEvent(db, { name: 'Fair', date: DAY })).id;
	market = (await createEvent(db, { name: 'Market', date: DAY })).id;
});

/** A sale of one untaxed "other" line, so its total is exactly `cents`. */
async function sell(
	cents: number,
	over: { eventId?: string | null; pay?: string; at?: number } = {}
) {
	return await recordSale(db, {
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

const set = async (
	field: 'start' | 'counted',
	cents: number | null,
	over: { eventId?: string | null; day?: string; at?: number; userId?: string | null } = {}
) =>
	await setTill(db, {
		eventId: over.eventId === undefined ? fair : over.eventId,
		day: over.day ?? DAY,
		field,
		cents,
		at: over.at ?? NOW,
		userId: over.userId ?? null
	});

describe('till', () => {
	it('the expected figure is start plus live cash sales', async () => {
		await sell(1250);
		await sell(2000);
		await sell(999, { pay: card });
		await set('start', 10000);
		expect(await tillFigures(db, fair, DAY)).toMatchObject({
			startCents: 10000,
			cashSalesCents: 3250,
			expectedCents: 13250,
			countedCents: null,
			overShortCents: null
		});
		await set('counted', 13000);
		expect(await tillFigures(db, fair, DAY)).toMatchObject({
			countedCents: 13000,
			overShortCents: -250
		});
	});

	it('a voided sale or one moved to another event leaves the expected figure', async () => {
		const a = await sell(1000);
		const b = await sell(500);
		await sell(250);
		await set('start', 0);
		await voidSale(db, a.id, 'Mistake', NOW + 1);
		await setSaleEvent(db, b.id, market);
		expect(await tillFigures(db, fair, DAY)).toMatchObject({
			cashSalesCents: 250,
			expectedCents: 250
		});
		expect((await tillFigures(db, market, DAY)).cashSalesCents).toBe(500);
	});

	it('a day till counts only no-event sales of that business day', async () => {
		await updateSettings(db, {
			businessName: 'Bakes',
			currency: 'USD',
			timezone: 'America/Chicago'
		});
		await sell(700, { eventId: null, at: Date.UTC(2026, 11, 7, 5, 30) }); // Dec 6 in Chicago
		await sell(400, { eventId: null, at: Date.UTC(2026, 11, 7, 18) });
		await sell(900, { at: Date.UTC(2026, 11, 7, 18) });
		expect((await tillFigures(db, null, DAY)).cashSalesCents).toBe(400);
		expect((await tillFigures(db, null, '2026-12-06')).cashSalesCents).toBe(700);
	});

	it('with no start, expected and over/short are unknown', async () => {
		await sell(1500);
		await set('counted', 1500);
		expect(await tillFigures(db, fair, DAY)).toMatchObject({
			startCents: null,
			cashSalesCents: 1500,
			expectedCents: null,
			countedCents: 1500,
			overShortCents: null
		});
	});

	it('an older value does not overwrite a newer one', async () => {
		await set('start', 500, { at: 2000 });
		await set('start', 900, { at: 1000 });
		expect((await tillFigures(db, fair, DAY)).startCents).toBe(500);
		await set('start', 700, { at: 3000 });
		expect((await tillFigures(db, fair, DAY)).startCents).toBe(700);
		expect(await db.select().from(tills).all()).toHaveLength(1);
	});

	it('records who changed it last, only when the value changes', async () => {
		await set('start', 500, { at: 1000, userId: 'u1' });
		await set('start', 500, { at: 2000, userId: 'u2' });
		expect(await tillFigures(db, fair, DAY)).toMatchObject({ updatedBy: 'u1', updatedAt: 1000 });
	});

	it('rejects a bad amount, an unknown event and a bad day', async () => {
		const msg = 'Enter an amount like 100 or 100.00';
		await expect(set('start', -1)).rejects.toThrow(msg);
		await expect(set('start', 1.5)).rejects.toThrow(msg);
		await expect(set('start', 100_000_000)).rejects.toThrow(msg);
		await expect(set('start', 100, { eventId: 'nope' })).rejects.toThrow('Event not found');
		await expect(set('start', 100, { eventId: null, day: '12/07/2026' })).rejects.toThrow(
			'Pick a day'
		);
		expect(await db.select().from(tills).all()).toHaveLength(0);
	});

	it('tillStates says which tills are started', async () => {
		await set('start', 100);
		await set('counted', 100, { eventId: market });
		expect(await tillStates(db, [fair, market], DAY)).toEqual([
			{ key: `event:${fair}`, started: true },
			{ key: `event:${market}`, started: false },
			{ key: `day:${DAY}`, started: false }
		]);
		expect(tillKey(null, DAY)).toBe(`day:${DAY}`);
	});

	const money = (c: number) => formatMoney(c, 'USD', 'en-US');
	const lines = async () =>
		(await tillView(db, fair, DAY, money)).lines.map((l) => `${l.label} ${l.text}`);

	it('tillView shows the till in order', async () => {
		await sell(34250);
		await set('start', 10000);
		await set('counted', 43800);
		expect(await lines()).toEqual([
			'Started with $100.00',
			'+ Cash sales $342.50',
			'Expected $442.50',
			'Counted $438.00',
			'Short −$4.50'
		]);
		expect(await tillView(db, fair, DAY, money)).toMatchObject({
			note: null,
			startInput: '100.00',
			countedInput: '438.00'
		});
		await set('counted', 44450, { at: NOW + 1 });
		expect((await lines()).at(-1)).toBe('Over +$2.00');
		await set('counted', 44250, { at: NOW + 2 });
		expect((await lines()).at(-1)).toBe('Even $0.00');
	});

	it('tillView says when the starting cash is unknown', async () => {
		await sell(500);
		await set('counted', 500);
		const v = await tillView(db, fair, DAY, money);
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
		await set('start', 10000);
		await set('counted', 9000);
		await correctTill(db, {
			eventId: fair,
			day: DAY,
			startCents: 10000,
			countedCents: null,
			userId: sam,
			now: NOW + 60_000
		});
		expect(await tillFigures(db, fair, DAY)).toMatchObject({
			startCents: 10000,
			countedCents: null,
			updatedBy: sam
		});
		expect((await tillView(db, fair, DAY, money)).changedText).toBe(
			'Changed by Sam · Dec 7, 6:01 PM'
		);
	});

	it('a correction leaves the amount nobody changed', async () => {
		// A count from a phone lands after the page was drawn; the owner corrects only the start.
		await set('counted', 9000, { at: NOW });
		await correctTill(db, {
			eventId: fair,
			day: DAY,
			startCents: 12000,
			userId: null,
			now: NOW + 60_000
		});
		expect(await tillFigures(db, fair, DAY)).toMatchObject({
			startCents: 12000,
			countedCents: 9000
		});
		// A count entered on a phone before the correction, synced after it, still counts.
		await set('counted', 9500, { at: NOW + 30_000 });
		expect((await tillFigures(db, fair, DAY)).countedCents).toBe(9500);
	});
});
