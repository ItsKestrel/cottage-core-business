import type { CoreDb } from '../../src/lib/core/db/types';

let db: CoreDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { actions, load } from '../../src/routes/(app)/settings/categories/+page.server';
import { openTestDb } from './helpers/db';

type Fn = (e: unknown) => Promise<any>;

function form(values: Record<string, string>) {
	const fd = new FormData();
	for (const [k, v] of Object.entries(values)) fd.set(k, v);
	return new Request('http://localhost/x', { method: 'POST', body: fd });
}

const act = (name: string, values: Record<string, string>) =>
	(actions[name] as unknown as Fn)({ request: form(values) });
const page = async () =>
	(load as unknown as Fn)({ url: new URL('http://localhost/settings/categories') });

beforeEach(async () => {
	db = await openTestDb();
});

const find = async (name: string) => {
	const d = await page();
	return [...d.items, ...d.archived].find((c: { name: string }) => c.name === name);
};

describe('expense category actions', () => {
	it('adds a category that shows in the load', async () => {
		expect(await act('add', { name: 'Classes' })).toMatchObject({ action: 'add', ok: true });
		expect(await find('Classes')).toBeTruthy();
	});

	it('rejects a duplicate name with a name error', async () => {
		const r = await act('add', { name: 'marketing' });
		expect(r.status).toBe(400);
		expect(r.data.action).toBe('add');
		expect(r.data.fields.name).toBeTruthy();
		expect(r.data.values.name).toBe('marketing');
	});

	it('returns the id with a rename error', async () => {
		const m = await find('Marketing');
		const r = await act('rename', { id: m.id, name: '' });
		expect(r.status).toBe(400);
		expect(r.data).toMatchObject({ action: 'rename', id: m.id });
		expect(r.data.fields.name).toBeTruthy();
	});

	it('renames a system category', async () => {
		const i = await find('Ingredients');
		await act('rename', { id: i.id, name: 'Food' });
		expect(await find('Food')).toMatchObject({ canArchive: false });
	});

	it('refuses to archive a system category', async () => {
		const i = await find('Ingredients');
		const r = await act('archive', { id: i.id });
		expect(r.status).toBe(400);
		expect(r.data.fields.category).toBeTruthy();
		expect((await find('Ingredients')).archived).toBe(false);
	});

	it('archives then restores a category', async () => {
		const m = await find('Marketing');
		await act('archive', { id: m.id });
		let d = await page();
		expect(d.archived.map((c: { name: string }) => c.name)).toEqual(['Marketing']);
		expect(d.items.some((c: { name: string }) => c.name === 'Marketing')).toBe(false);
		await act('restore', { id: m.id });
		d = await page();
		expect(d.archived).toEqual([]);
		expect(d.items.some((c: { name: string }) => c.name === 'Marketing')).toBe(true);
	});
});
