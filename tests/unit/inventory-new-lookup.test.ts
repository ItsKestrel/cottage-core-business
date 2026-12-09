import { stringify } from 'devalue';
import { updateSettings } from '../../src/lib/core/settings';
import { openDb } from '../../src/lib/server/db';
import { createOwner } from '../../src/lib/server/users';
import { load as backend } from '../../src/routes/(app)/inventory/new/page.backend';
import { load as pageLoad } from '../../src/routes/(app)/inventory/new/+page';
import { testEvent } from './helpers/event';

const CODE = '0036000291452';

async function newDb() {
	const db = openDb(':memory:');
	await createOwner(db, {
		username: 'sam',
		displayName: 'Sam',
		password: 'password123',
		pin: '1234',
		businessName: 'Sam Bakes',
		currency: 'USD',
		timezone: 'UTC'
	});
	return db;
}

/** The page's load, with /api/load answered by the backend load and the barcode endpoint by `barcode`. */
async function run(
	db: ReturnType<typeof openDb>,
	query: string,
	barcode: (url: URL) => Response | Promise<Response>
) {
	const url = new URL('http://localhost/inventory/new' + query);
	const asked: string[] = [];
	const fetch = async (input: string) => {
		asked.push(input);
		if (input.startsWith('/api/load'))
			return Response.json({
				type: 'data',
				data: stringify(await backend(testEvent({ db, url: url.href })))
			});
		return barcode(new URL(input, url));
	};
	const data = await (pageLoad as unknown as (e: unknown) => Promise<any>)({
		url,
		params: {},
		fetch,
		untrack: <T>(fn: () => T) => fn()
	});
	return { data, asked: asked.filter((a) => !a.startsWith('/api/load')) };
}

const found = () => Response.json({ code: CODE, known: null, name: 'Looked Up Flour' });

it('asks the barcode endpoint for the name when lookup is on', async () => {
	const db = await newDb();
	await updateSettings(db, { barcodeLookup: true });
	const { data, asked } = await run(db, '?barcode=' + CODE, found);
	expect(data.scan).toEqual({ code: CODE, known: null, name: 'Looked Up Flour' });
	expect(asked).toEqual([`/inventory/barcode?code=${CODE}`]);
});

it('makes no lookup when lookup is off', async () => {
	const db = await newDb();
	const { data, asked } = await run(db, '?barcode=' + CODE, found);
	expect(data.scan).toEqual({ code: CODE, known: null, name: null });
	expect(asked).toEqual([]);
});

it('keeps the scan with no name when the lookup fails', async () => {
	const db = await newDb();
	await updateSettings(db, { barcodeLookup: true });
	const failed = await run(db, '?barcode=' + CODE, () => new Response('no', { status: 502 }));
	expect(failed.data.scan).toEqual({ code: CODE, known: null, name: null });
	const thrown = await run(db, '?barcode=' + CODE, () => {
		throw new Error('offline');
	});
	expect(thrown.data.scan).toEqual({ code: CODE, known: null, name: null });
});

it('has no scan without a barcode, or with an unreadable one', async () => {
	const db = await newDb();
	await updateSettings(db, { barcodeLookup: true });
	expect((await run(db, '', found)).data.scan).toBeNull();
	const bad = await run(db, '?barcode=036000291453', found);
	expect(bad.data.scan).toBeNull();
	expect(bad.asked).toEqual([]);
});
