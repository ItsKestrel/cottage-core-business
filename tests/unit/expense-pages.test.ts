import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, type AppDb } from '../../src/lib/server/db';
import { createOwner } from '../../src/lib/server/users';
import { listExpenseCategories } from '../../src/lib/server/expenses/categories';
import { getExpense, recordExpense } from '../../src/lib/server/expenses/expenses';
import { businessDate } from '../../src/lib/dates';
import { addPackage, createItem } from '../../src/lib/server/inventory/items';
import { getRecipe, saveRecipe } from '../../src/lib/server/recipes/recipes';
import { saveSession, type SaveInput } from '../../src/lib/server/kitchen/make';
import { ingDraft, recipeDraft, stageDraft } from './recipe-fixtures';

let db: AppDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { load as listLoad } from '../../src/routes/(app)/expenses/+page.server';
import { actions, load as detailLoad } from '../../src/routes/(app)/expenses/[id]/+page.server';
import { GET } from '../../src/routes/(app)/expenses/[id]/receipt/+server';

type Fn = (e: unknown) => Promise<any>;

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8]);

let dataDir: string;
const cat = (name: string) => listExpenseCategories(db).find((c) => c.name === name)!.id;

function add(
	spentOn: string,
	amountCents: number,
	category: string,
	payee: string,
	receipt?: boolean
) {
	return recordExpense(
		db,
		{
			spentOn,
			amountCents,
			categoryId: cat(category),
			payee,
			lines: [],
			receipt: receipt ? JPEG : null,
			userId: null
		},
		{ timeZone: 'UTC', receiptsDir: join(dataDir, 'receipts') }
	).id;
}

const list = (query = '') =>
	(listLoad as unknown as Fn)({ url: new URL('http://localhost/expenses' + query) });
const detail = async (id: string, query = '') =>
	(detailLoad as unknown as Fn)({
		params: { id },
		url: new URL(`http://localhost/expenses/${id}${query}`)
	});
const act = (name: 'void', id: string, values: Record<string, string>) => {
	const fd = new FormData();
	for (const [k, v] of Object.entries(values)) fd.set(k, v);
	return (actions[name] as unknown as Fn)({
		request: new Request('http://localhost/x', { method: 'POST', body: fd }),
		params: { id }
	});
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
		username: 'quinn',
		displayName: 'Quinn',
		password: 'password123',
		pin: '1234',
		businessName: 'Quinn Bakes',
		currency: 'USD',
		timezone: 'UTC'
	});
});

afterEach(() => {
	rmSync(dataDir, { recursive: true, force: true });
	delete process.env.DATA_DIR;
});

describe('expenses list', () => {
	it('lists the month newest first with totals by category, leaving out voided', async () => {
		add('2026-03-02', 1000, 'Equipment', 'Target');
		add('2026-03-09', 550, 'Marketing', 'Printer');
		const gone = add('2026-03-05', 9999, 'Marketing', 'Oops');
		await act('void', gone, { reason: 'dup' });
		const data = await list('?month=2026-03');
		expect(data.month).toBe('2026-03');
		expect(data.rows.map((r: any) => r.payeeName)).toEqual(['Printer', 'Target']);
		expect(data.rows[0]).toMatchObject({
			date: 'Mar 9, 2026',
			businessText: '$5.50',
			paidText: null
		});
		expect(data.businessText).toBe('$15.50');
		expect(data.categories.map((c: any) => [c.name, c.text])).toEqual([
			['Equipment', '$10.00'],
			['Marketing', '$5.50']
		]);
		expect(data.personalText).toBeNull();
		expect(data.prevMonth).toBe('2026-02');
		expect(data.nextMonth).toBe('2026-04');
	});

	it('falls back to the current month for a bad month and has no next month there', async () => {
		const data = await list('?month=2026-13');
		expect(data.month).toBe(thisMonth());
		expect(data.nextMonth).toBeNull();
		expect(data.rows).toEqual([]);
	});
});

describe('expense detail', () => {
	it('404s for an unknown id', async () => {
		await expect(detail('nope')).rejects.toMatchObject({ status: 404 });
	});

	it('shows the saved notice and the facts', async () => {
		const id = add('2026-03-02', 1250, 'Equipment', 'Target');
		const data = await detail(id, '?saved=1');
		expect(data).toMatchObject({
			saved: true,
			payeeName: 'Target',
			businessText: '$12.50',
			personalText: '$0.00',
			receipt: null
		});
	});

	it('void needs a reason', async () => {
		const id = add('2026-03-02', 1250, 'Equipment', 'Target');
		const r = await act('void', id, { reason: '  ' });
		expect(r.status).toBe(400);
		expect(r.data.fields.reason).toBeTruthy();
		expect(getExpense(db, id)!.voided).toBe(false);
		await act('void', id, { reason: 'typo' });
		expect((await detail(id)).voidReason).toBe('typo');
	});

	it('shows the cascade message when voiding re-costs a later make session', async () => {
		const flour = createItem(db, {
			name: 'Flour',
			kind: 'ingredient',
			dimension: 'mass',
			displayUnit: 'g'
		}).id;
		const pkg = addPackage(db, flour, { size: 1000, unit: 'g' }).id;
		const id = recordExpense(
			db,
			{
				spentOn: '2026-03-02',
				amountCents: 1000,
				categoryId: null,
				payee: 'Costco',
				lines: [{ kind: 'stock', itemId: flour, packageId: pkg, count: 1, priceEachCents: 1000 }],
				userId: null
			},
			{ timeZone: 'UTC', receiptsDir: join(dataDir, 'receipts') }
		).id;
		const recipe = saveRecipe(
			db,
			recipeDraft({
				stages: [stageDraft({ key: 'bake', name: 'Bake', unit: 'count', countLabel: 'cookie' })],
				lines: [ingDraft(flour, { amount: '600', stage: 'bake' })]
			})
		);
		saveSession(db, {
			recipeId: recipe,
			stopStageId: getRecipe(db, recipe)!.stages[0].id,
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
			recosted: 'This changed costs for 1 make session and 0 packs'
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
		const id = add('2026-03-02', 1250, 'Equipment', 'Target', true);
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
		const id = add('2026-03-02', 1250, 'Equipment', 'Target');
		await expect(receipt(id)).rejects.toMatchObject({ status: 404 });
		await expect(receipt('nope')).rejects.toMatchObject({ status: 404 });
	});
});
