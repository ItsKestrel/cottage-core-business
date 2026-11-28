import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, type AppDb } from '../../src/lib/server/db';
import { updateSettings } from '../../src/lib/server/settings';
import { listExpenseCategories } from '../../src/lib/server/expenses/categories';
import { recordExpense } from '../../src/lib/server/expenses/expenses';
import { addPackage, createItem } from '../../src/lib/server/inventory/items';
import { todayYmd } from '../../src/lib/dates';

let db: AppDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { load } from '../../src/routes/(app)/reports/expenses/+page.server';

type Data = {
	title: string;
	backHref: string;
	prevHref: string;
	extra: string;
	items: { label: string; href: string; amountText: string }[];
	payees: { payee: string; totalText: string; lines: { href: string; amountText: string }[] }[];
};

const run = async (query: string) =>
	(await (load as unknown as (e: { url: URL }) => unknown)({
		url: new URL(`http://localhost/reports/expenses${query}`)
	})) as Data;

let dir: string;
const cat = (name: string) =>
	listExpenseCategories(db, { includeArchived: true }).find((c) => c.name === name)!.id;

beforeEach(() => {
	db = openDb(':memory:');
	dir = mkdtempSync(join(tmpdir(), 'reports-expenses-'));
	updateSettings(db, { businessName: 'B', currency: 'USD', timezone: 'UTC' });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const spend = (input: Parameters<typeof recordExpense>[1]) =>
	recordExpense(db, input, { timeZone: 'UTC', now: Date.now(), receiptsDir: dir });

it('groups ingredients by item', async () => {
	const item = createItem(db, {
		name: 'Flour',
		kind: 'ingredient',
		dimension: 'mass',
		displayUnit: 'lb'
	});
	const pkg = addPackage(db, item.id, { size: 1, unit: 'lb' }).id;
	spend({
		spentOn: todayYmd('UTC'),
		amountCents: 1000,
		categoryId: cat('Ingredients'),
		payee: 'Costco',
		lines: [{ kind: 'stock', itemId: item.id, packageId: pkg, count: 2, priceEachCents: 500 }],
		userId: null
	});
	const c = cat('Ingredients');
	const data = await run(`?cat=${c}`);
	expect(data.title).toBe('Ingredients · $10.00');
	expect(data.items[0]).toMatchObject({
		label: 'Flour',
		href: `/inventory/${item.id}`,
		amountText: '$10.00 · 2 lb · 1 purchase'
	});
	expect(data.extra).toBe(`cat=${c}`);
	expect(data.backHref).toMatch(/^\/reports\?p=week&d=/);
	expect(data.prevHref).toContain(`cat=${c}`);
});

it('404 for an unknown category', async () => {
	await expect(run('?cat=nope')).rejects.toMatchObject({ status: 404 });
	await expect(run('')).rejects.toMatchObject({ status: 404 });
});
