import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CoreDb } from '../../src/lib/core/db/types';
import { updateSettings } from '../../src/lib/core/settings';
import { listExpenseCategories } from '../../src/lib/core/expenses/categories';
import { recordExpense } from '../../src/lib/core/expenses/expenses';
import { addPackage, createItem } from '../../src/lib/core/inventory/items';
import { todayYmd } from '../../src/lib/dates';

let db: CoreDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { load } from '../../src/routes/(app)/reports/expenses/+page.server';
import { openTestDb } from './helpers/db';
import { memoryFiles } from './helpers/memory-files';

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
const cat = async (name: string) =>
	(await listExpenseCategories(db, { includeArchived: true })).find((c) => c.name === name)!.id;

beforeEach(async () => {
	db = await openTestDb();
	dir = mkdtempSync(join(tmpdir(), 'reports-expenses-'));
	await updateSettings(db, { businessName: 'B', currency: 'USD', timezone: 'UTC' });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const spend = async (input: Parameters<typeof recordExpense>[2]) =>
	await recordExpense(db, memoryFiles(), input, { timeZone: 'UTC', now: Date.now() });

it('groups ingredients by item', async () => {
	const item = await createItem(db, {
		name: 'Flour',
		kind: 'ingredient',
		dimension: 'mass',
		displayUnit: 'lb'
	});
	const pkg = (await addPackage(db, item.id, { size: 1, unit: 'lb' })).id;
	await spend({
		spentOn: todayYmd('UTC'),
		amountCents: 1000,
		categoryId: await cat('Ingredients'),
		payee: 'Costco',
		lines: [{ kind: 'stock', itemId: item.id, packageId: pkg, count: 2, priceEachCents: 500 }],
		userId: null
	});
	const c = await cat('Ingredients');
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
