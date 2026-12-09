// Slow request bodies and network lookups must not hold the database lock: while one request
// waits on its client or on the network, other requests still get their turn.
import type { CoreDb } from '../../src/lib/core/db/types';
import { runExclusive } from '../../src/lib/core/db/lock';
import { updateSettings } from '../../src/lib/core/settings';

let db: CoreDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { handler } from '../../src/lib/server/form-action';
import { cardActions } from '../../src/lib/server/settings-form';
import { POST as sync } from '../../src/routes/sell/sync/+server';
import { POST as apiAction } from '../../src/routes/api/action/+server';
import { listPaymentTypes } from '../../src/lib/core/selling/setup';
import { GET as barcode } from '../../src/routes/(app)/inventory/barcode/+server';
import { openTestDb } from './helpers/db';

/** A request whose body arrives only when release() is called, as from a slow client. */
function slowRequest(url: string, body: string, contentType: string) {
	let release!: () => void;
	const arrived = new Promise<void>((r) => (release = r));
	const stream = new ReadableStream<Uint8Array>({
		async pull(controller) {
			await arrived;
			controller.enqueue(new TextEncoder().encode(body));
			controller.close();
		}
	});
	const request = new Request(url, {
		method: 'POST',
		body: stream,
		headers: { 'content-type': contentType },
		duplex: 'half'
	} as RequestInit);
	return { request, release };
}

/** Resolves to 'free' if the lock can be taken now, or 'held' if it is still busy shortly after. */
const lockState = () =>
	Promise.race([
		runExclusive(async () => 'free' as const),
		new Promise<'held'>((r) => setTimeout(() => r('held'), 200))
	]);

beforeEach(async () => {
	db = await openTestDb();
	await updateSettings(db, { businessName: 'X', currency: 'USD', timezone: 'UTC' });
});

const FORM = 'application/x-www-form-urlencoded';

it('a form action waits for its body outside the lock', async () => {
	const seen: string[] = [];
	const action = handler('save', (data) => void seen.push(String(data.get('name'))));
	const { request, release } = slowRequest('http://localhost/x', 'name=Quinn', FORM);
	const pending = action({ request });
	expect(await lockState()).toBe('free');
	release();
	expect(await pending).toEqual({ action: 'save', ok: true });
	expect(seen).toEqual(['Quinn']);
});

it('a settings card waits for its body outside the lock', async () => {
	const save = cardActions('tax').tax as unknown as (e: unknown) => Promise<unknown>;
	const { request, release } = slowRequest('http://localhost/x', 'taxRatePercent=8', FORM);
	const pending = save({ request });
	expect(await lockState()).toBe('free');
	release();
	await pending;
});

it('a backend action waits for its body outside the lock', async () => {
	const { request, release } = slowRequest(
		'http://localhost/api/action?url=' + encodeURIComponent('/settings/payment-types?/addPayment'),
		'label=Zelle',
		FORM
	);
	const pending = (apiAction as unknown as (e: unknown) => Promise<Response>)({
		request,
		url: new URL(request.url),
		cookies: { get: () => undefined, set() {}, delete() {} },
		locals: { user: null, session: null }
	});
	expect(await lockState()).toBe('free');
	release();
	expect(await (await pending).json()).toMatchObject({ type: 'success' });
	expect((await listPaymentTypes(db)).map((p) => p.label)).toContain('Zelle');
});

it('the till sync waits for its body outside the lock', async () => {
	const { request, release } = slowRequest(
		'http://localhost/sell/sync',
		JSON.stringify({ ops: [] }),
		'application/json'
	);
	const pending = (sync as unknown as (e: unknown) => Promise<Response>)({
		request,
		locals: { user: { id: 'u', areas: ['selling'] } }
	});
	expect(await lockState()).toBe('free');
	release();
	const res = await pending;
	expect(res.status).toBe(200);
	expect(await res.json()).toEqual({ results: [] });
});

it('a barcode scan looks its name up outside the lock', async () => {
	await updateSettings(db, { barcodeLookup: true });
	let answer!: (res: Response) => void;
	const fetch = vi.fn(() => new Promise<Response>((r) => (answer = r)));
	const pending = (barcode as unknown as (e: unknown) => Promise<Response>)({
		url: new URL('http://localhost/inventory/barcode?code=4006381333931'),
		fetch
	});
	await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
	expect(await lockState()).toBe('free');
	answer(new Response(JSON.stringify({ status: 1, product: { product_name: 'Flour' } })));
	expect(await (await pending).json()).toEqual({
		code: '4006381333931',
		known: null,
		name: 'Flour'
	});
});
