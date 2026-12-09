import { count } from 'drizzle-orm';
import type { CoreDb } from '../../src/lib/core/db/types';
import { expenses } from '../../src/lib/core/db/schema';
import { ValidationError } from '../../src/lib/core/errors';
import { updateSettings } from '../../src/lib/core/settings';
import { boothFeeExpense, createEvent, recordBoothFee } from '../../src/lib/core/events/events';
import { listExpenseCategories } from '../../src/lib/core/expenses/categories';
import { getExpense, recordExpense, voidExpense } from '../../src/lib/core/expenses/expenses';
import { openTestDb } from './helpers/db';
import { memoryFiles } from './helpers/memory-files';

const NOW = Date.UTC(2026, 10, 27, 12);
let db: CoreDb;

beforeEach(async () => {
	db = await openTestDb();
	await updateSettings(db, { businessName: 'Bakes', currency: 'USD', timezone: 'UTC' });
});

const expenseCount = async () => (await db.select({ n: count() }).from(expenses).get())!.n;

describe('recordBoothFee', () => {
	it('makes one booth expense for the event, paid to it, on its date', async () => {
		const ev = await createEvent(db, {
			name: 'Holiday Market',
			date: '2026-11-20',
			boothFeeCents: 4000
		});
		expect(await boothFeeExpense(db, ev.id)).toBeNull();
		const { expenseId } = await recordBoothFee(db, memoryFiles(), ev.id, null, NOW);
		const e = (await getExpense(db, expenseId))!;
		expect(e).toMatchObject({
			spentOn: '2026-11-20',
			amountCents: 4000,
			businessCents: 4000,
			eventId: ev.id,
			orderId: null,
			voided: false
		});
		expect(e.payee.name).toBe('Holiday Market');
		expect(e.lines).toHaveLength(1);
		expect(e.lines[0]).toMatchObject({ categoryId: 'cat-booth-event-fees', lineCents: 4000 });
		expect(await boothFeeExpense(db, ev.id)).toBe(expenseId);
	});

	it('returns the same expense on a second call', async () => {
		const ev = await createEvent(db, { name: 'Fair', date: '2026-11-20', boothFeeCents: 2500 });
		const first = (await recordBoothFee(db, memoryFiles(), ev.id, null, NOW)).expenseId;
		expect((await recordBoothFee(db, memoryFiles(), ev.id, null, NOW + 1000)).expenseId).toBe(
			first
		);
		expect(await expenseCount()).toBe(1);
	});

	it('makes a new one after the first is voided', async () => {
		const ev = await createEvent(db, { name: 'Fair', date: '2026-11-20', boothFeeCents: 2500 });
		const first = (await recordBoothFee(db, memoryFiles(), ev.id, null, NOW)).expenseId;
		await voidExpense(db, first, 'Wrong amount', NOW + 1000);
		expect(await boothFeeExpense(db, ev.id)).toBeNull();
		const second = (await recordBoothFee(db, memoryFiles(), ev.id, null, NOW + 2000)).expenseId;
		expect(second).not.toBe(first);
		expect(await expenseCount()).toBe(2);
	});

	it('records a booth fee paid ahead of a future event on the event date', async () => {
		const ev = await createEvent(db, { name: 'Winter', date: '2026-12-20', boothFeeCents: 3000 });
		const { expenseId } = await recordBoothFee(db, memoryFiles(), ev.id, null, NOW);
		expect((await getExpense(db, expenseId))!.spentOn).toBe('2026-12-20');
	});

	it('refuses an event with no booth fee', async () => {
		const none = await createEvent(db, { name: 'Free', date: '2026-11-20' });
		const zero = await createEvent(db, { name: 'Zero', date: '2026-11-20', boothFeeCents: 0 });
		for (const id of [none.id, zero.id]) {
			try {
				await recordBoothFee(db, memoryFiles(), id, null, NOW);
				expect.unreachable();
			} catch (e) {
				expect(e).toBeInstanceOf(ValidationError);
				expect((e as ValidationError).fields).toEqual({
					boothFee: 'Add the booth fee to the event first'
				});
			}
		}
		expect(await expenseCount()).toBe(0);
	});

	it('ignores an expense for the event in another category', async () => {
		const ev = await createEvent(db, { name: 'Fair', date: '2026-11-20', boothFeeCents: 2500 });
		const other = (await listExpenseCategories(db)).find((c) => c.id !== 'cat-booth-event-fees')!;
		await recordExpense(
			db,
			memoryFiles(),
			{
				spentOn: '2026-11-20',
				amountCents: 900,
				categoryId: other.id,
				payee: 'Fair',
				lines: [],
				userId: null,
				eventId: ev.id
			},
			{ timeZone: 'UTC', now: NOW }
		);
		expect(await boothFeeExpense(db, ev.id)).toBeNull();
		await recordBoothFee(db, memoryFiles(), ev.id, null, NOW);
		expect(await expenseCount()).toBe(2);
	});

	it('a booth fee dated ahead can be corrected keeping its event date', async () => {
		const ev = await createEvent(db, { name: 'Winter', date: '2026-12-20', boothFeeCents: 3000 });
		const { expenseId } = await recordBoothFee(db, memoryFiles(), ev.id, null, NOW);
		const fixed = (
			await recordExpense(
				db,
				memoryFiles(),
				{
					spentOn: '2026-12-20',
					amountCents: 3500,
					categoryId: 'cat-booth-event-fees',
					payee: 'Winter',
					lines: [],
					userId: null,
					eventId: ev.id,
					replaces: { id: expenseId, reason: 'Fee went up' }
				},
				{ timeZone: 'UTC', now: NOW + 1000 }
			)
		).id;
		expect(await getExpense(db, fixed)).toMatchObject({ spentOn: '2026-12-20', amountCents: 3500 });
		expect((await getExpense(db, expenseId))!.voided).toBe(true);
		expect(await boothFeeExpense(db, ev.id)).toBe(fixed);
	});

	it('still refuses a future date on an ordinary new expense', async () => {
		try {
			await recordExpense(
				db,
				memoryFiles(),
				{
					spentOn: '2026-12-20',
					amountCents: 500,
					categoryId: 'cat-booth-event-fees',
					payee: 'Someone',
					lines: [],
					userId: null
				},
				{ timeZone: 'UTC', now: NOW }
			);
			expect.unreachable();
		} catch (e) {
			expect((e as ValidationError).fields).toEqual({ spentOn: "Date can't be in the future" });
		}
	});
});
