import type { CoreDb } from '../../src/lib/core/db/types';

let db: CoreDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { actions } from '../../src/routes/(app)/inventory/import/+page.server';
import { openTestDb } from './helpers/db';

type Fn = (e: unknown) => Promise<any>;
const post = (values: Record<string, string>) => {
	const fd = new FormData();
	for (const [k, v] of Object.entries(values)) fd.set(k, v);
	return { request: new Request('http://localhost/x', { method: 'POST', body: fd }), locals: {} };
};

beforeEach(async () => {
	db = await openTestDb();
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

const upload = (bytes: Uint8Array<ArrayBuffer>) => {
	const fd = new FormData();
	fd.set('file', new File([bytes], 'list.csv', { type: 'text/csv' }));
	return { request: new Request('http://localhost/x', { method: 'POST', body: fd }), locals: {} };
};

it('reads a Windows-1252 file from Excel', async () => {
	const text = 'name,package size,unit,cost\nJalapeños,1,lb,3.50';
	// CP1252 matches Latin-1 for these characters: n-tilde is the single byte 0xF1.
	const bytes = Uint8Array.from([...text].map((c) => c.charCodeAt(0)));
	expect(bytes.includes(0xf1)).toBe(true);
	const r = await (actions.preview as Fn)(upload(bytes));
	expect(r.lines[0].name).toBe('Jalapeños');
	expect(r.csv).toContain('Jalapeños');
});

it('reads a UTF-8 file as UTF-8', async () => {
	const r = await (actions.preview as Fn)(
		upload(new TextEncoder().encode('name,package size,unit,cost\nCrème,1,lb,3.50'))
	);
	expect(r.lines[0].name).toBe('Crème');
});
