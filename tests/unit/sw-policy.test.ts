import {
	cachesToDelete,
	dataIsCacheable,
	isLoginPage,
	routeOf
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
