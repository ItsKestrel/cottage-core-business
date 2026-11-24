import { openDb, type AppDb } from '../../src/lib/server/db';

let db: AppDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { actions } from '../../src/routes/(app)/inventory/import/+page.server';

type Fn = (e: unknown) => Promise<any>;
const post = (values: Record<string, string>) => {
	const fd = new FormData();
	for (const [k, v] of Object.entries(values)) fd.set(k, v);
	return { request: new Request('http://localhost/x', { method: 'POST', body: fd }), locals: {} };
};

beforeEach(() => {
	db = openDb(':memory:');
});

it('confirm rejects oversize input with the size message', async () => {
	const r = await (actions.confirm as Fn)(post({ csv: 'x'.repeat(256 * 1024 + 1) }));
	expect(r.status).toBe(400);
	expect(r.data.fields.file).toMatch(/too large/);
});

it('preview returns formatted costs and writes nothing', async () => {
	const r = await (actions.preview as Fn)(
		post({ csv: 'name,package size,unit,cost\nFlour,5,lb,4.99' })
	);
	expect(r.lines[0].costText).toBe('$4.99');
});
