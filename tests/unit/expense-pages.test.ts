import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createOwner } from '../../src/lib/server/users';
import { listExpenseCategories } from '../../src/lib/core/expenses/categories';
import { getExpense, recordExpense } from '../../src/lib/core/expenses/expenses';
import { businessDate } from '../../src/lib/dates';
import { addPackage, createItem } from '../../src/lib/core/inventory/items';
import { getRecipe, saveRecipe } from '../../src/lib/core/recipes/recipes';
import { saveSession, type SaveInput } from '../../src/lib/core/kitchen/make';
import { ingDraft, recipeDraft, stageDraft } from './recipe-fixtures';

let db: AppDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { load as listLoad } from '../../src/routes/(app)/expenses/page.backend';
import { actions, load as detailLoad } from '../../src/routes/(app)/expenses/[id]/page.backend';
import { GET } from '../../src/routes/(app)/expenses/[id]/receipt/+server';
import { openDb, type AppDb } from '../../src/lib/server/db';
import { serverFiles } from '../../src/lib/server/files';
import { testEvent } from './helpers/event';

type Fn = (e: unknown) => Promise<any>;

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8]);

let dataDir: string;
const cat = async (name: string) =>
	(await listExpenseCategories(db)).find((c) => c.name === name)!.id;

async function add(
	spentOn: string,
	amountCents: number,
	category: string,
	payee: string,
	receipt?: boolean
) {
	return (
		await recordExpense(
			db,
			serverFiles(dataDir),
			{
				spentOn,
				amountCents,
				categoryId: await cat(category),
				payee,
				lines: [],
				receipt: receipt ? JPEG : null,
				userId: null
			},
			{ timeZone: 'UTC' }
		)
	).id;
}

const list = (query = '') =>
	(listLoad as unknown as Fn)(testEvent({ db, url: '/expenses' + query }));
const detail = async (id: string, query = '') =>
	(detailLoad as unknown as Fn)(testEvent({ db, url: `/expenses/${id}${query}`, params: { id } }));
const act = (name: 'void', id: string, values: Record<string, string>) => {
	const fd = new FormData();
	for (const [k, v] of Object.entries(values)) fd.set(k, v);
	return (actions[name] as unknown as Fn)(
		testEvent({ db, url: `/expenses/${id}?/${name}`, params: { id }, formData: fd })
	);
};
const receipt = async (id: string) => (GET as unknown as Fn)({ params: { id } });

function thisMonth() {
	const d = businessDate(new Date(), 'UTC');
	return `${d.year}-${String(d.month).padStart(2, '0')}`;
}

beforeEach(async () => {
	db = openDb(':memory:');
	dataDir = mkdtempSync(join(tmpdir(), 'expense-pages-'));
	process.env.DATA_DIR = dataDir;
	await createOwner(db, {
		username: 'sam',
		displayName: 'Sam',
		password: 'password123',
		pin: '1234',
		businessName: 'Sam Bakes',
		currency: 'USD',
		timezone: 'UTC'
	});
});

afterEach(() => {
	rmSync(dataDir, { recursive: true, force: true });
	delete process.env.DATA_DIR;
});

describe('expenses list', () => {
	it('opens the current month by default', async () => {
		const data = await list();
		const m = thisMonth();
		expect(data.period).toMatchObject({ kind: 'month', from: `${m}-01` });
		expect(data.count).toBe(0);
		expect(data.months).toHaveLength(12);
		expect(data.months[11]).toMatchObject({ month: m, current: true });
		expect(data.days).toEqual([]);
	});

	it('redirects an old month link', async () => {
		await expect(list('?month=2026-10')).rejects.toMatchObject({
			status: 303,
			location: '/expenses?p=month&d=2026-10-01'
		});
	});

	it('ignores a bad month link', async () => {
		const data = await list('?month=2026-13');
		expect(data.period.kind).toBe('month');
	});

	it('totals and compares with the previous period', async () => {
		await add('2026-11-02', 1000, 'Equipment', 'Target');
		await add('2026-11-09', 550, 'Marketing', 'Printer');
		await add('2026-10-09', 1000, 'Marketing', 'Printer');
		const gone = await add('2026-11-05', 9999, 'Marketing', 'Oops');
		await act('void', gone, { reason: 'dup' });
		const data = await list('?p=month&d=2026-11-01');
		expect(data.totalText).toBe('$15.50');
		expect(data.count).toBe(2);
		expect(data.changeText).toBe('▲ 55% vs Oct');
		expect(data.prevHref).toBe('/expenses?p=month&d=2026-10-01');
		expect(data.months[11]).toMatchObject({
			month: '2026-11',
			label: 'Nov 2026',
			text: '$15.50',
			current: true
		});
		expect(data.months[10]).toMatchObject({ month: '2026-10', text: '$10.00', current: false });
		const cats = Object.fromEntries(data.categories.map((c: any) => [c.label, c]));
		expect(cats.Marketing.note).toEqual({ text: '▼45%', trend: 'down' });
		expect(cats.Equipment.note).toEqual({ text: 'new', trend: 'new' });
		expect(cats.Equipment.href).toBe(
			`/expenses?p=month&d=2026-11-01&cat=${await cat('Equipment')}`
		);
		expect(data.reportHref).toBe('/reports?p=month&d=2026-11-01');
		expect(data.rises).toEqual([]);
		// Only a custom range has nothing to compare with.
		const r = await list('?p=range&from=2026-11-01&to=2026-11-30');
		expect(r.changeText).toBeNull();
		expect(r.categories[0].note).toBeUndefined();
	});

	it('compares the period so far with the same stretch of the last one, as the reports do', async () => {
		await add('2026-10-02', 1000, 'Equipment', 'Target');
		await add('2026-10-28', 5000, 'Equipment', 'Target'); // past the elapsed stretch
		await add('2026-11-03', 1100, 'Equipment', 'Target');
		await add('2026-11-25', 9000, 'Equipment', 'Target'); // after "today": in the total only
		vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-10T12:00:00Z') });
		try {
			const data = await list('?p=month&d=2026-11-01');
			expect(data.totalText).toBe('$101.00');
			expect(data.changeText).toBe('▲ 10% vs Oct');
		} finally {
			vi.useRealTimers();
		}
	});

	it('shows the previous amount when there was nothing before', async () => {
		await add('2026-11-02', 1000, 'Equipment', 'Target');
		const data = await list('?p=month&d=2026-11-01');
		expect(data.changeText).toBe('Nothing spent in Oct');
	});

	it('does not claim a month had nothing when only the matching stretch was empty', async () => {
		await add('2026-11-09', 550, 'Marketing', 'Printer');
		await add('2026-11-20', 1000, 'Marketing', 'Printer');
		await add('2026-12-01', 300, 'Marketing', 'Printer');
		vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-01T12:00:00Z') });
		try {
			const month = await list('?p=month&d=2026-12-01');
			expect(month.changeText).toBe('Nothing spent by Nov 1');
			const year = await list('?p=year&d=2026-12-01');
			expect(year.changeText).toBe('Nothing spent last year');
		} finally {
			vi.useRealTimers();
		}
	});

	it('groups rows by day and filters by search and category', async () => {
		await add('2026-11-28', 1000, 'Equipment', 'Target', true);
		await add('2026-11-28', 550, 'Marketing', 'Printer');
		await add('2026-11-25', 700, 'Marketing', 'Target');
		const base = '?p=month&d=2026-11-01';
		const all = await list(base);
		expect(all.days.map((d: any) => [d.label, d.rows.length])).toEqual([
			['Sat Nov 28', 2],
			['Wed Nov 25', 1]
		]);
		const row = all.days[0].rows.find((r: any) => r.payeeName === 'Target');
		expect(row).toMatchObject({
			amountText: '$10.00',
			ofText: null,
			hasReceipt: true,
			categoryText: 'Equipment',
			itemCount: '1 item'
		});
		const found = await list(`${base}&q=target`);
		expect(found.q).toBe('target');
		expect(found.days.flatMap((d: any) => d.rows).map((r: any) => r.payeeName)).toEqual([
			'Target',
			'Target'
		]);
		// The tile and cards stay whole-period.
		expect(found.totalText).toBe('$22.50');
		const filtered = await list(`${base}&cat=${await cat('Marketing')}`);
		expect(filtered.cat).toBe(await cat('Marketing'));
		expect(filtered.days.flatMap((d: any) => d.rows.map((r: any) => r.payeeName))).toEqual([
			'Printer',
			'Target'
		]);
		const none = await list(`${base}&q=zzz`);
		expect(none.days).toEqual([]);
	});

	it('shows the matching amount and "of" the total for a filtered multi-category expense', async () => {
		await recordExpense(
			db,
			serverFiles(dataDir),
			{
				spentOn: '2026-11-10',
				amountCents: 1550,
				categoryId: null,
				payee: 'Mixed',
				lines: [
					{
						kind: 'other',
						description: 'Pan',
						categoryId: await cat('Equipment'),
						amountCents: 1000
					},
					{
						kind: 'other',
						description: 'Flyer',
						categoryId: await cat('Marketing'),
						amountCents: 550
					}
				],
				userId: null
			},
			{ timeZone: 'UTC' }
		);
		const base = '?p=month&d=2026-11-01';
		const plain = (await list(base)).days[0].rows[0];
		expect(plain).toMatchObject({
			categoryText: '2 categories',
			amountText: '$15.50',
			ofText: null
		});
		const row = (await list(`${base}&cat=${await cat('Marketing')}`)).days[0].rows[0];
		expect(row).toMatchObject({ amountText: '$5.50', ofText: 'of $15.50' });
	});

	it('lists price rises biggest first, with the top 5 on the card and all in the sheet', async () => {
		const rise = async (n: number) => {
			const item = (
				await createItem(db, {
					name: `Item ${n}`,
					kind: 'ingredient',
					dimension: 'mass',
					displayUnit: 'lb'
				})
			).id;
			const pkg = (await addPackage(db, item, { size: 5, unit: 'lb' })).id;
			const buy = async (spentOn: string, priceEachCents: number) =>
				await recordExpense(
					db,
					serverFiles(dataDir),
					{
						spentOn,
						amountCents: null,
						categoryId: null,
						payee: 'Costco',
						lines: [{ kind: 'stock', itemId: item, packageId: pkg, count: 1, priceEachCents }],
						userId: null
					},
					{ timeZone: 'UTC' }
				);
			await buy('2026-10-05', 500); // $1.00 per lb
			await buy('2026-11-05', 500 + n * 50); // 10% more per step
		};
		for (const n of [1, 2, 3, 4, 5, 6]) await rise(n);
		const data = await list('?p=month&d=2026-11-01');
		expect(data.allRises).toHaveLength(6);
		expect(data.rises).toHaveLength(5);
		expect(data.rises[0]).toMatchObject({
			itemName: 'Item 6',
			payeeName: 'Costco',
			nowText: '$1.60/lb',
			wasText: 'was $1.00',
			pctText: '▲ 60%'
		});
		expect(data.rises.map((r: any) => r.itemName)).toEqual([
			'Item 6',
			'Item 5',
			'Item 4',
			'Item 3',
			'Item 2'
		]);
		expect(data.allRises[5].itemName).toBe('Item 1');
	});
});

describe('expense detail', () => {
	it('404s for an unknown id', async () => {
		await expect(detail('nope')).rejects.toMatchObject({ status: 404 });
	});

	it('shows the saved notice and the facts', async () => {
		const id = await add('2026-03-02', 1250, 'Equipment', 'Target');
		const data = await detail(id, '?saved=1');
		expect(data).toMatchObject({
			saved: true,
			payeeName: 'Target',
			totalText: '$12.50',
			receiptTotalText: null,
			itemCount: 1,
			receipt: null
		});
	});

	const trip = async (amountCents: number | null) =>
		(
			await recordExpense(
				db,
				serverFiles(dataDir),
				{
					spentOn: '2026-11-28',
					amountCents,
					categoryId: null,
					payee: 'Costco',
					paymentMethod: 'Visa',
					lines: [
						{
							kind: 'other',
							description: 'Tape',
							categoryId: await cat('Supplies'),
							amountCents: 1000
						}
					],
					userId: null
				},
				{ timeZone: 'UTC' }
			)
		).id;

	it('shows the receipt total only when it differs', async () => {
		const differs = await detail(await trip(800));
		expect(differs).toMatchObject({ totalText: '$10.00', receiptTotalText: '$8.00', itemCount: 1 });
		const same = await detail(await trip(1000));
		expect(same).toMatchObject({ totalText: '$10.00', receiptTotalText: null });
		expect(same.subtitle).toBe('Sat Nov 28 · Visa');
	});

	it('shows the year only when the expense is from another year', async () => {
		const thisYear = new Date().getFullYear();
		const old = await detail(await add(`${thisYear - 1}-11-28`, 1000, 'Equipment', 'Target'));
		expect(old.subtitle).toMatch(new RegExp(`^[A-Z][a-z]{2} Nov 28, ${thisYear - 1}$`));
		const now = await detail(await add(`${thisYear}-01-05`, 1000, 'Equipment', 'Target'));
		expect(now.subtitle).toMatch(/^[A-Z][a-z]{2} Jan 5$/);
		const withCard = await detail(await trip(1000));
		expect(withCard.subtitle).toMatch(
			new RegExp(thisYear === 2026 ? '^Sat Nov 28 · Visa$' : ', 2026 · Visa$')
		);
	});

	it('has no business or personal text', async () => {
		const data = await detail(await trip(800));
		expect(Object.keys(data).filter((k) => /personal|business/i.test(k))).toEqual([]);
		expect(Object.keys(data)).not.toContain('amountText');
	});

	it('void needs a reason', async () => {
		const id = await add('2026-03-02', 1250, 'Equipment', 'Target');
		const r = await act('void', id, { reason: '  ' });
		expect(r.status).toBe(400);
		expect(r.data.fields.reason).toBeTruthy();
		expect((await getExpense(db, id))!.voided).toBe(false);
		await act('void', id, { reason: 'typo' });
		expect((await detail(id)).voidReason).toBe('typo');
	});

	it('shows the cascade message when voiding re-costs a later make session', async () => {
		const flour = (
			await createItem(db, {
				name: 'Flour',
				kind: 'ingredient',
				dimension: 'mass',
				displayUnit: 'g'
			})
		).id;
		const pkg = (await addPackage(db, flour, { size: 1000, unit: 'g' })).id;
		const id = (
			await recordExpense(
				db,
				serverFiles(dataDir),
				{
					spentOn: '2026-03-02',
					amountCents: 1000,
					categoryId: null,
					payee: 'Costco',
					lines: [{ kind: 'stock', itemId: flour, packageId: pkg, count: 1, priceEachCents: 1000 }],
					userId: null
				},
				{ timeZone: 'UTC' }
			)
		).id;
		const recipe = await saveRecipe(
			db,
			recipeDraft({
				stages: [stageDraft({ key: 'bake', name: 'Bake', unit: 'count', countLabel: 'cookie' })],
				lines: [ingDraft(flour, { amount: '600', stage: 'bake' })]
			})
		);
		await saveSession(db, {
			recipeId: recipe,
			stopStageId: (await getRecipe(db, recipe))!.stages[0].id,
			from: { kind: 'scratch', batches: 1 },
			count: 12,
			location: 'pantry',
			links: {},
			occurredAt: Date.UTC(2026, 2, 5, 12),
			userId: null
		} as SaveInput);
		const r = await act('void', id, { reason: 'wrong store' });
		expect(r).toMatchObject({
			ok: true,
			recosted: 'This changed costs for 1 make session'
		});
		expect((await detail(id, '?sessions=2&packs=1')).recosted).toBe(
			'This changed costs for 2 make sessions and 1 pack'
		);
	});

	it('has only the plain void action; correcting happens on the Add expense page', () => {
		expect(Object.keys(actions)).toEqual(['void']);
	});
});

describe('receipt route', () => {
	it('sends the stored photo with its headers', async () => {
		const id = await add('2026-03-02', 1250, 'Equipment', 'Target', true);
		const res: Response = await receipt(id);
		expect(res.status).toBe(200);
		expect(res.headers.get('Content-Type')).toBe('image/jpeg');
		expect(res.headers.get('Cache-Control')).toBe('no-store');
		expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
		expect(new Uint8Array(await res.arrayBuffer())).toEqual(JPEG);
		expect((await detail(id)).receipt).toMatchObject({
			inline: true,
			src: `/expenses/${id}/receipt`
		});
	});

	it('404s without a receipt or for an unknown expense', async () => {
		const id = await add('2026-03-02', 1250, 'Equipment', 'Target');
		await expect(receipt(id)).rejects.toMatchObject({ status: 404 });
		await expect(receipt('nope')).rejects.toMatchObject({ status: 404 });
	});
});
