import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CoreDb } from '../../src/lib/core/db/types';
import { updateSettings } from '../../src/lib/core/settings';
import { createProduct } from '../../src/lib/core/products/products';
import { addStockByHand } from '../../src/lib/core/products/stock';
import { recordSale } from '../../src/lib/core/selling/sales';
import { listPaymentTypes } from '../../src/lib/core/selling/setup';
import { listExpenseCategories } from '../../src/lib/core/expenses/categories';
import { recordExpense } from '../../src/lib/core/expenses/expenses';
import { todayYmd } from '../../src/lib/dates';

let db: CoreDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { load } from '../../src/routes/(app)/reports/+page.server';
import { openTestDb } from './helpers/db';
import { memoryFiles } from './helpers/memory-files';

type Data = {
	period: { kind: string; from: string; to: string };
	grossProfitText: string;
	marginText: string | null;
	changeText: string | null;
	salesText: string;
	channelText: string | null;
	cogsText: string;
	costsMissing: boolean;
	bars: { key: string; costCents: number; profitCents: number; href: string; readout: string }[];
	dayRows: unknown[];
	cash: { categories: { href: string }[] };
};

const run = async (query = '') =>
	(await (load as unknown as (e: { url: URL }) => unknown)({
		url: new URL(`http://localhost/reports${query}`)
	})) as Data;

let dir: string;
let card: string;
let cookie: string;

beforeEach(async () => {
	db = await openTestDb();
	dir = mkdtempSync(join(tmpdir(), 'reports-page-'));
	await updateSettings(db, { businessName: 'B', currency: 'USD', timezone: 'UTC' });
	card = (await listPaymentTypes(db)).find((t) => t.label === 'Card')!.id;
	cookie = (
		await createProduct(db, { name: 'Cookie', priceCents: 300, taxable: true, forSale: true })
	).id;
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const sellCookies = async (qty: number) =>
	await recordSale(db, {
		id: crypto.randomUUID(),
		occurredAt: Date.now(),
		eventId: null,
		paymentTypeId: card,
		saleDiscount: null,
		lines: [{ kind: 'product', productId: cookie, qty, discount: null }],
		userId: null
	});

it('defaults to this week', async () => {
	const data = await run();
	expect(data.period.kind).toBe('week');
	expect(data.bars).toHaveLength(7);
});

it('an empty period renders zeros', async () => {
	const data = await run();
	expect(data.grossProfitText).toBe('$0.00');
	expect(data.marginText).toBeNull();
	expect(data.bars.every((b) => b.costCents === 0)).toBe(true);
});

it('fills tiles from one sale', async () => {
	await addStockByHand(db, {
		productId: cookie,
		qty: 10,
		unitCostCents: 150,
		frozen: false,
		occurredAt: 1,
		userId: null
	});
	await sellCookies(4);
	const data = await run();
	expect(data).toMatchObject({
		grossProfitText: '$6.00',
		marginText: '50% margin',
		cogsText: '$6.00',
		salesText: '$12.00',
		channelText: 'booth $12.00',
		costsMissing: false
	});
	const today = data.bars.find((b) => b.key === todayYmd('UTC'))!;
	expect(today).toMatchObject({
		costCents: 600,
		profitCents: 600,
		href: `/reports?p=day&d=${todayYmd('UTC')}`
	});
	expect(today.readout).toMatch(/: sales \$12\.00 · cost \$6\.00 · gross profit \$6\.00$/);
	expect(data.changeText).toBe('▲ $6.00 vs last week');
});

it('a day period has rows, not bars', async () => {
	await sellCookies(1);
	const data = await run(`?p=day&d=${todayYmd('UTC')}`);
	expect(data.bars).toEqual([]);
	expect(data.dayRows).toHaveLength(1);
});

it('category links carry the period', async () => {
	const ingredients = (await listExpenseCategories(db)).find((c) => c.name === 'Ingredients')!.id;
	await recordExpense(
		db,
		memoryFiles(),
		{
			spentOn: todayYmd('UTC'),
			amountCents: 1000,
			categoryId: ingredients,
			payee: 'Costco',
			lines: [],
			userId: null
		},
		{ timeZone: 'UTC', now: Date.now() }
	);
	const data = await run();
	expect(data.cash.categories[0].href).toMatch(/^\/reports\/expenses\?cat=.+&p=week&d=/);
});

it('costsMissing is true when a sale has no cost', async () => {
	await sellCookies(1);
	expect((await run()).costsMissing).toBe(true);
});

it('links the Sales tile to the Sales report with the period', async () => {
	const data = (await run('?p=week&d=2026-11-25')) as Data & { salesHref: string };
	expect(data.salesHref).toBe('/reports/sales?p=week&d=2026-11-23');
});
