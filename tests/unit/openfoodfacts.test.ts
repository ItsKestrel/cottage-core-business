import type { CoreDb } from '../../src/lib/core/db/types';
import { updateSettings } from '../../src/lib/core/settings';
import { lookupBarcodeName } from '../../src/lib/core/inventory/openfoodfacts';

let db: CoreDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));
import { GET } from '../../src/routes/(app)/inventory/barcode/+server';
import { addPackage, createItem } from '../../src/lib/core/inventory/items';
import { attachBarcode, barcodeAnswer } from '../../src/lib/core/inventory/barcodes';
import { openTestDb } from './helpers/db';

const URL_OK =
	'https://world.openfoodfacts.org/api/v2/product/0036000291452.json?fields=product_name,brands';

const reply = (body: unknown, status = 200) =>
	Promise.resolve(new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }));

describe('lookupBarcodeName', () => {
	it('returns brand and name', async () => {
		const calls: { url: string; init?: RequestInit }[] = [];
		const fake = ((url: string, init?: RequestInit) => {
			calls.push({ url: String(url), init });
			return reply({
				status: 1,
				product: { product_name: 'Unbleached Flour', brands: 'King Arthur, KA' }
			});
		}) as unknown as typeof fetch;
		expect(await lookupBarcodeName('0036000291452', { fetch: fake })).toBe(
			'King Arthur Unbleached Flour'
		);
		expect(calls[0].url).toBe(URL_OK);
		const headers = Object.fromEntries(new Headers(calls[0].init?.headers).entries());
		expect(headers).toEqual({
			'user-agent':
				'CottageCoreBusiness/1.0.0 (self-hosted; +https://github.com/itskestrel/cottage-core-business)'
		});
	});

	it('uses the name alone without a brand, cut to 80 characters', async () => {
		const fake = (() =>
			reply({ status: 1, product: { product_name: 'x'.repeat(100) } })) as unknown as typeof fetch;
		expect(await lookupBarcodeName('0036000291452', { fetch: fake })).toBe('x'.repeat(80));
	});

	it('returns null for not found, bad JSON, HTTP 500, and a throwing fetch', async () => {
		const run = (f: unknown) => lookupBarcodeName('0036000291452', { fetch: f as typeof fetch });
		expect(await run(() => reply({ status: 0 }))).toBeNull();
		expect(await run(() => reply({ status: 1, product: { brands: 'A' } }))).toBeNull();
		expect(await run(() => reply('<html>'))).toBeNull();
		expect(await run(() => reply({ status: 1 }, 500))).toBeNull();
		expect(
			await run(() => {
				throw new Error('offline');
			})
		).toBeNull();
	});

	it('gives up after the timeout', async () => {
		const fake = ((_u: string, init?: RequestInit) =>
			new Promise((_res, rej) => {
				init?.signal?.addEventListener('abort', () => rej(new Error('aborted')));
			})) as unknown as typeof fetch;
		const t = Date.now();
		expect(await lookupBarcodeName('0036000291452', { fetch: fake, timeoutMs: 50 })).toBeNull();
		expect(Date.now() - t).toBeLessThan(1000);
	});
});

describe('barcodeAnswer and GET /inventory/barcode', () => {
	let flourId: string;
	beforeEach(async () => {
		db = await openTestDb();
		await updateSettings(db, { businessName: 'X', currency: 'USD', timezone: 'UTC' });
		const flour = await createItem(db, {
			name: 'Flour',
			kind: 'ingredient',
			category: 'Dry',
			dimension: 'mass',
			displayUnit: 'lb',
			minimum: 0
		});
		flourId = flour.id;
		await attachBarcode(
			db,
			(await addPackage(db, flour.id, { size: 5, unit: 'lb' })).id,
			'0036000291452'
		);
	});
	const call = async (code: string, fake: ReturnType<typeof vi.fn>) => {
		const res = await (GET as unknown as (e: unknown) => Promise<Response>)({
			url: new URL(`http://localhost/inventory/barcode?code=${code}`),
			fetch: fake
		});
		return res.json();
	};
	const ok = () =>
		vi.fn(() => reply({ status: 1, product: { product_name: 'Flour', brands: 'KA' } }));

	it('answers nulls for a bad code, without a call', async () => {
		await updateSettings(db, { barcodeLookup: true });
		const f = ok();
		expect(await call('%20', f)).toEqual({ code: null, known: null, name: null });
		expect(f).not.toHaveBeenCalled();
	});
	it('knows a code given as UPC-A with spaces, without a call', async () => {
		await updateSettings(db, { barcodeLookup: true });
		const f = ok();
		expect(await call('0%2036000-29145%202', f)).toEqual({
			code: '0036000291452',
			known: { itemId: flourId, itemName: 'Flour', packageLabel: '5 lb' },
			name: null
		});
		expect(f).not.toHaveBeenCalled();
	});
	it('looks up the name of an unknown code when on', async () => {
		await updateSettings(db, { barcodeLookup: true });
		const f = ok();
		expect(await call('4006381333931', f)).toEqual({
			code: '4006381333931',
			known: null,
			name: 'KA Flour'
		});
		expect(f).toHaveBeenCalledOnce();
	});
	it('gives no name and makes no call when lookup is off', async () => {
		const f = ok();
		expect(await call('4006381333931', f)).toEqual({
			code: '4006381333931',
			known: null,
			name: null
		});
		expect(f).not.toHaveBeenCalled();
	});
	it('lookup: false skips the name lookup but still finds a known item', async () => {
		await updateSettings(db, { barcodeLookup: true });
		const f = ok();
		const off = { lookup: false };
		expect(await barcodeAnswer(db, '4006381333931', f as unknown as typeof fetch, off)).toEqual({
			code: '4006381333931',
			known: null,
			name: null
		});
		expect(
			await barcodeAnswer(db, '036000291452', f as unknown as typeof fetch, off)
		).toMatchObject({ known: { itemName: 'Flour' }, name: null });
		expect(await call('4006381333931&lookup=0', f)).toEqual({
			code: '4006381333931',
			known: null,
			name: null
		});
		expect(f).not.toHaveBeenCalled();
	});
	it('barcodeAnswer works directly', async () => {
		await updateSettings(db, { barcodeLookup: true });
		const f = ok();
		expect(await barcodeAnswer(db, '036000291452', f as unknown as typeof fetch)).toMatchObject({
			code: '0036000291452',
			known: { itemName: 'Flour' },
			name: null
		});
		expect(await barcodeAnswer(db, '036000291453', f as unknown as typeof fetch)).toEqual({
			code: null,
			known: null,
			name: null
		});
	});
});
