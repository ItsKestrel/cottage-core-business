import { openDb, type AppDb } from '../../src/lib/server/db';
import { updateSettings } from '../../src/lib/server/settings';
import { lookupBarcodeName } from '../../src/lib/server/inventory/openfoodfacts';

let db: AppDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));
import { GET } from '../../src/routes/(app)/inventory/barcode-name/+server';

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
		expect(headers).toEqual({ 'user-agent': 'CottageFoodApp/1.0 (self-hosted)' });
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

describe('GET /inventory/barcode-name', () => {
	beforeEach(() => {
		db = openDb(':memory:');
		updateSettings(db, { businessName: 'X', currency: 'USD', timezone: 'UTC' });
	});
	const call = async (code: string, fake: ReturnType<typeof vi.fn>) => {
		const res = await (GET as unknown as (e: unknown) => Promise<Response>)({
			url: new URL(`http://localhost/inventory/barcode-name?code=${code}`),
			fetch: fake
		});
		return res.json();
	};
	const ok = () =>
		vi.fn(() => reply({ status: 1, product: { product_name: 'Flour', brands: 'KA' } }));

	it('does nothing when the setting is off', async () => {
		const f = ok();
		expect(await call('0036000291452', f)).toEqual({ name: null });
		expect(f).not.toHaveBeenCalled();
	});
	it('returns the name when on', async () => {
		updateSettings(db, { barcodeLookup: true });
		const f = ok();
		expect(await call('0036000291452', f)).toEqual({ name: 'KA Flour' });
		expect(f).toHaveBeenCalledOnce();
	});
	it('returns null without a call for a bad code', async () => {
		updateSettings(db, { barcodeLookup: true });
		const f = ok();
		expect(await call('%20', f)).toEqual({ name: null });
		expect(f).not.toHaveBeenCalled();
	});
});
