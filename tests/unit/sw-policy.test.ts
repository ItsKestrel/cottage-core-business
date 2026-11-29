import {
	SELL_TIMEOUT_MS,
	cachesToDelete,
	dataIsCacheable,
	isLoginPage,
	offlineStart,
	routeOf,
	useCachedInstead
} from '../../src/lib/offline/sw-policy';

const origin = 'https://shop.example.ts.net';
const assets = new Set(['/_app/immutable/x.js', '/offline.html']);
const at = (path: string, method = 'GET', mode = 'cors', from = origin) =>
	routeOf(new URL(path, from), { method, mode }, origin, assets);

describe('routeOf', () => {
	it('passes a POST', () => {
		expect(at('/sell', 'POST', 'navigate')).toBe('pass');
		expect(at('/sell/sync', 'POST')).toBe('pass');
	});
	it('passes another origin', () => {
		expect(at('/_app/immutable/x.js', 'GET', 'cors', 'https://cdn.example.com')).toBe('pass');
	});
	it('serves a built asset from the cache', () => {
		expect(at('/_app/immutable/x.js')).toBe('asset');
	});
	it('a navigate to /sell is the sell page', () => {
		expect(at('/sell', 'GET', 'navigate')).toBe('sell-page');
	});
	it('/sell/__data.json with any query is sell data', () => {
		expect(at('/sell/__data.json?x-sveltekit-invalidated=01')).toBe('sell-data');
		expect(at('/sell/__data.json')).toBe('sell-data');
	});
	it('any other navigate is navigate', () => {
		expect(at('/items', 'GET', 'navigate')).toBe('navigate');
		expect(at('/sell/enter', 'GET', 'navigate')).toBe('navigate');
	});
	it('everything else passes', () => {
		expect(at('/sell/sync')).toBe('pass');
		expect(at('/items/__data.json')).toBe('pass');
		expect(at('/sell')).toBe('pass');
	});
});

describe('reports are never cached', () => {
	it('sends reports and CSV downloads to the network, never a sell cache', () => {
		for (const path of ['/reports', '/reports/export', '/reports/export/sales', '/reports/tax']) {
			expect(at(path, 'GET', 'navigate')).toBe('navigate');
			expect(at(path)).toBe('pass');
			expect(at(`${path}/__data.json`)).toBe('pass');
		}
	});
});

describe('dataIsCacheable', () => {
	it('only caches a data response', () => {
		expect(dataIsCacheable({ type: 'data', nodes: [] })).toBe(true);
		expect(dataIsCacheable({ type: 'redirect', location: '/unlock' })).toBe(false);
		expect(dataIsCacheable({ type: 'error', error: {} })).toBe(false);
		expect(dataIsCacheable(null)).toBe(false);
		expect(dataIsCacheable('data')).toBe(false);
	});
});

describe('isLoginPage', () => {
	it('is true only for /login', () => {
		expect(isLoginPage(new URL('/login', origin))).toBe(true);
		expect(isLoginPage(new URL('/login?next=%2Fsell', origin))).toBe(true);
		expect(isLoginPage(new URL('/login/x', origin))).toBe(false);
		expect(isLoginPage(new URL('/sell', origin))).toBe(false);
	});
});

describe('cachesToDelete', () => {
	it('keeps old caches until the new version holds /sell', () => {
		const names = ['app-1', 'sell-1', 'app-2', 'sell-2', 'other'];
		expect(cachesToDelete(names, '2', false)).toEqual([]);
		expect(cachesToDelete(names, '2', true)).toEqual(['app-1', 'sell-1']);
	});
	it('never deletes names without its prefixes', () => {
		expect(cachesToDelete(['other', 'apps-1', 'seller-1', 'app-3'], '2', true)).toEqual(['app-3']);
	});
});

describe('routeOf: offline updates and sign-out', () => {
	it("any built file is an asset, even one only an older version's cache holds", () => {
		expect(at('/_app/immutable/nodes/7.OldHash.js')).toBe('asset');
		expect(at('/_app/immutable/assets/0.OldHash.css')).toBe('asset');
		expect(at('/_app/immutable/nodes/7.OldHash.js', 'POST')).toBe('pass');
		expect(at('/_app/immutable/nodes/7.OldHash.js', 'GET', 'cors', 'https://cdn.example.com')).toBe(
			'pass'
		);
		expect(at('/_app/version.json')).toBe('pass');
	});
	it("the login page's data is login-data", () => {
		expect(at('/login/__data.json')).toBe('login-data');
		expect(at('/login/__data.json?x-sveltekit-invalidated=01')).toBe('login-data');
		expect(at('/login/__data.json', 'POST')).toBe('pass');
		expect(at('/login', 'GET', 'navigate')).toBe('navigate');
	});
});

describe('useCachedInstead', () => {
	it('serves the cached copy when the network is slow, down or failing', () => {
		expect(useCachedInstead('timeout', true)).toBe(true);
		expect(useCachedInstead('error', true)).toBe(true);
		expect(useCachedInstead({ status: 500 }, true)).toBe(true);
		expect(useCachedInstead({ status: 502 }, true)).toBe(true);
		expect(useCachedInstead({ status: 503 }, true)).toBe(true);
	});
	it('passes good answers, redirects and 4xx through as they come', () => {
		expect(useCachedInstead({ status: 200 }, true)).toBe(false);
		expect(useCachedInstead({ status: 303 }, true)).toBe(false);
		// An opaqueredirect (a navigation's redirect) has status 0.
		expect(useCachedInstead({ status: 0 }, true)).toBe(false);
		expect(useCachedInstead({ status: 403 }, true)).toBe(false);
		expect(useCachedInstead({ status: 404 }, true)).toBe(false);
	});
	it('with nothing cached, never chooses the cache', () => {
		expect(useCachedInstead('timeout', false)).toBe(false);
		expect(useCachedInstead('error', false)).toBe(false);
		expect(useCachedInstead({ status: 503 }, false)).toBe(false);
	});
	it('gives the network about four seconds', () => {
		expect(SELL_TIMEOUT_MS).toBeGreaterThanOrEqual(3000);
		expect(SELL_TIMEOUT_MS).toBeLessThanOrEqual(5000);
	});
});

describe('offlineStart', () => {
	it('is true only for the start page, whatever the query', () => {
		expect(offlineStart(new URL('/', origin))).toBe(true);
		expect(offlineStart(new URL('/?x=1', origin))).toBe(true);
		expect(offlineStart(new URL('/sell', origin))).toBe(false);
		expect(offlineStart(new URL('/products', origin))).toBe(false);
	});
});
