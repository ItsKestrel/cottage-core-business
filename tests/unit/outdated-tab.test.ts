// A tab opened before an update still runs the old version's code, which asks for page data at
// addresses this version answers with nothing. Refusing those makes the old code notice the new
// version and load the page afresh, instead of drawing it with its data missing.
import { unflatten } from 'devalue';
import { createSession, enterSelling, lockSession } from '../../src/lib/server/auth/session';
import { createOwner } from '../../src/lib/server/users';
import { asksForMovedData } from '../../src/lib/backend/server/outdated-tab';

let db: AppDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { handle } from '../../src/hooks.server';
import { GET as apiLoad } from '../../src/routes/api/load/+server';
import { openDb, type AppDb } from '../../src/lib/server/db';

const asks = (routeId: string | null, mask: string | null) =>
	asksForMovedData(
		routeId,
		new URL(
			`http://localhost/x/__data.json${mask === null ? '' : `?x-sveltekit-invalidated=${mask}`}`
		)
	);

it('refuses page data that no longer loads this way', () => {
	expect(asks('/(app)/orders', '001')).toBe(true);
	expect(asks('/sell', '001')).toBe(true);
	expect(asks('/(app)/orders/[id]', '101')).toBe(true);
});

it('refuses nested layout data, which no longer loads this way', () => {
	expect(asks('/(app)/orders', '010')).toBe(true);
	expect(asks('/(app)/settings/backup', '011')).toBe(true);
});

it('answers the root layout', () => {
	expect(asks('/(app)/orders', '100')).toBe(false);
	expect(asks('/(app)/orders', '000')).toBe(false);
});

it('answers pages that still load on the server', () => {
	expect(asks('/(app)/settings/backup', '001')).toBe(false);
	expect(asks('/(app)/settings/users', '101')).toBe(false);
	expect(asks('/unlock', '11')).toBe(false);
});

it('leaves an unknown page or a request without a mask to SvelteKit', () => {
	expect(asks(null, '001')).toBe(false);
	expect(asks('/(app)/orders', null)).toBe(false);
});

describe('through the hook', () => {
	let ownerId: string;
	beforeEach(async () => {
		db = openDb(':memory:');
		ownerId = (
			await createOwner(db, {
				username: 'quinn',
				displayName: 'Quinn',
				password: 'password123',
				pin: '1234',
				businessName: 'Quinn Bakes',
				currency: 'USD',
				timezone: 'UTC'
			})
		).id;
	});

	/** As SvelteKit calls the hook: `event.url` is the page's own, `request.url` is as sent. */
	function call(routeId: string, page: string, request: Request, token: string) {
		const resolve = vi.fn(async () => new Response('resolved'));
		const fetch = vi.fn(async (_url: string, _init: RequestInit) => new Response('forwarded'));
		const event = {
			url: new URL(page, 'http://localhost'),
			request,
			route: { id: routeId },
			isDataRequest: new URL(request.url).pathname.endsWith('/__data.json'),
			cookies: { get: (k: string) => (k === 'session' ? token : undefined), set() {}, delete() {} },
			locals: {},
			fetch
		};
		return { res: (handle as any)({ event, resolve }) as Promise<Response>, resolve, fetch };
	}
	const data = (path: string, mask: string) =>
		new Request(`http://localhost${path}/__data.json?x-sveltekit-invalidated=${mask}`);
	const post = (path: string, headers: Record<string, string> = {}) =>
		new Request(`http://localhost${path}`, {
			method: 'POST',
			headers,
			body: new URLSearchParams({ name: 'Lemon cake' })
		});
	const signIn = () => createSession(db, ownerId, { userAgent: '', now: Date.now() });

	it("answers 503 to an old tab's page data", async () => {
		const { res, resolve } = call(
			'/(app)/orders',
			'/orders',
			data('/orders', '001'),
			signIn().token
		);
		expect((await res).status).toBe(503);
		expect((await res).headers.get('cache-control')).toBe('no-store');
		expect(resolve).not.toHaveBeenCalled();
	});

	it("lets this version's own data requests through", async () => {
		const { res } = call('/(app)/orders', '/orders', data('/orders', '100'), signIn().token);
		expect(await (await res).text()).toBe('resolved');
	});

	it('still sends a locked old tab to /unlock', async () => {
		const { token, session } = signIn();
		lockSession(db, session.id, Date.now());
		const { res } = call('/(app)/orders', '/orders', data('/orders', '001'), token);
		await expect(res).rejects.toMatchObject({ status: 303 });
	});

	it("passes an old tab's form to the page's action", async () => {
		const { res, fetch, resolve } = call(
			'/(app)/products/new',
			'/products/new?/save',
			post('/products/new?/save', { 'x-sveltekit-action': 'true' }),
			signIn().token
		);
		expect(await (await res).text()).toBe('forwarded');
		expect(resolve).not.toHaveBeenCalled();
		const [url, init] = fetch.mock.calls[0];
		expect(new URL(url, 'http://localhost').pathname).toBe('/api/action');
		expect(new URL(url, 'http://localhost').searchParams.get('url')).toBe('/products/new?/save');
		expect((await new Response(init.body, { headers: init.headers }).formData()).get('name')).toBe(
			'Lemon cake'
		);
	});

	it('leaves the forms of pages that still save on the server alone', async () => {
		const { res, fetch } = call(
			'/account/pin',
			'/account/pin',
			post('/account/pin', { 'x-sveltekit-action': 'true' }),
			signIn().token
		);
		expect(await (await res).text()).toBe('resolved');
		expect(fetch).not.toHaveBeenCalled();
	});

	describe('an old selling screen', () => {
		/** The hook with the real /api/load behind `event.fetch`, and SvelteKit's own answer. */
		function sell(page: string, mask: string, token: string) {
			const cookies = {
				get: (k: string) => (k === 'session' ? token : undefined),
				set() {},
				delete() {}
			};
			const fetch = (path: string) => {
				const url = new URL(path, 'http://localhost');
				return (handle as any)({
					event: {
						url,
						request: new Request(url),
						route: { id: '/api/load' },
						isDataRequest: false,
						cookies,
						locals: {}
					},
					resolve: (e: unknown) => (apiLoad as (e: unknown) => Promise<Response>)(e)
				}) as Promise<Response>;
			};
			const root =
				mask[0] === '1'
					? { type: 'data', data: [{ hasUser: 1 }, true], uses: {} }
					: { type: 'skip' };
			return (handle as any)({
				event: {
					url: new URL(page, 'http://localhost'),
					request: data(page, mask),
					route: { id: page },
					isDataRequest: true,
					cookies,
					locals: {},
					fetch
				},
				resolve: async () => Response.json({ type: 'data', nodes: [root, null, null] })
			}) as Promise<Response>;
		}
		const selling = () => {
			const { token, session } = signIn();
			enterSelling(db, session.id, Date.now());
			return token;
		};

		it('gets current data when it refreshes, and refreshes again after the next sync', async () => {
			const res = await sell('/sell', '001', selling());
			expect(res.status).toBe(200);
			const { type, nodes } = await res.json();
			expect(type).toBe('data');
			expect(nodes.slice(0, 2)).toEqual([{ type: 'skip' }, null]);
			expect(nodes[2]).toMatchObject({ type: 'data', uses: { dependencies: ['app:sell'] } });
			const page = unflatten(nodes[2].data);
			expect(page).toMatchObject({ products: [], todayCount: 0 });
		});

		it("gets its bar's data too when it asks for it", async () => {
			const { nodes } = await (await sell('/sell/leftovers', '111', selling())).json();
			expect(unflatten(nodes[0].data)).toEqual({ hasUser: true });
			expect(unflatten(nodes[1].data)).toMatchObject({ businessName: 'Quinn Bakes' });
			expect(unflatten(nodes[2].data)).toHaveProperty('rows');
		});

		it('is sent to enter Selling mode when it has not yet', async () => {
			const answer = await (await sell('/sell', '011', signIn().token)).json();
			expect(answer).toMatchObject({ type: 'redirect', location: '/sell/enter' });
		});
	});
});
