import { AREAS, type Area } from '../../src/lib/areas';
import { cookieSecure, decideAccess, decodePath } from '../../src/lib/server/auth/access';

type U = { areas: Area[]; hasPin: boolean } | null;
const all: U = { areas: [...AREAS], hasPin: true };
const sellOnly: U = { areas: ['selling'], hasPin: true };
const noPinAll: U = { areas: [...AREAS], hasPin: false };
const noPinSellOnly: U = { areas: ['selling'], hasPin: false };
const kitchenOnly: U = { areas: ['kitchen'], hasPin: true };
const sellOrders: U = { areas: ['selling', 'orders'], hasPin: true };

const allow = { kind: 'allow' };
const redir = (to: string) => ({ kind: 'redirect', to });
const forbidden = { kind: 'forbidden' };

const rows: [string, string, boolean, U, boolean, object][] = [
	// rule 1
	['/health', 'GET', false, null, false, allow],
	['/health', 'GET', true, null, false, allow],
	// rule 2
	['/', 'GET', false, null, false, redir('/setup')],
	['/login', 'GET', false, null, false, redir('/setup')],
	['/setup', 'GET', false, null, false, allow],
	['/setup/x', 'POST', false, null, false, allow],
	// rule 3
	['/setup', 'GET', true, null, false, redir('/login')],
	['/setup', 'GET', true, all, false, redir('/')],
	// restoring on a fresh install: only while no user exists, then exactly like /setup
	['/setup/restore', 'GET', false, null, false, allow],
	['/setup/restore', 'POST', false, null, false, allow],
	['/setup/restore/upload', 'POST', false, null, false, allow],
	['/setup/restore', 'GET', true, null, false, redir('/login')],
	['/setup/restore', 'POST', true, null, false, redir('/login')],
	['/setup/restore', 'GET', true, all, false, redir('/')],
	['/setup/restore/upload', 'POST', true, null, false, redir('/login')],
	// rule 4
	['/login', 'GET', true, null, false, allow],
	['/login', 'GET', true, all, false, redir('/')],
	['/login', 'GET', true, sellOnly, false, redir('/sell')],
	// rule 5
	['/', 'GET', true, null, false, redir('/login')],
	['/reports', 'GET', true, null, false, redir('/login')],
	['/logout', 'POST', true, null, false, redir('/login')],
	// rule 6
	['/logout', 'POST', true, all, true, allow],
	['/logout', 'POST', true, noPinSellOnly, false, allow],
	// rule 7
	['/unlock', 'GET', true, all, true, allow],
	['/reports', 'GET', true, all, true, redir('/unlock')],
	['/sell', 'GET', true, sellOnly, true, redir('/unlock')],
	// rule 8
	['/', 'GET', true, noPinAll, false, redir('/account/pin')],
	['/account/pin', 'GET', true, noPinAll, false, allow],
	['/sell', 'GET', true, noPinSellOnly, false, redir('/account/pin')],
	// rule 9
	['/sell', 'GET', true, sellOnly, false, allow],
	['/sell/cart', 'POST', true, sellOnly, false, allow],
	['/lock', 'POST', true, sellOnly, false, allow],
	['/unlock', 'GET', true, sellOnly, false, allow],
	['/account/pin', 'GET', true, sellOnly, false, allow],
	['/', 'GET', true, sellOnly, false, redir('/sell')],
	['/settings', 'GET', true, sellOnly, false, forbidden],
	['/settings/users', 'POST', true, sellOnly, false, forbidden],
	['/settings/selling', 'GET', true, sellOnly, false, forbidden],
	['/settings/selling', 'POST', true, sellOnly, false, forbidden],
	// backups are Admin-only: the page, its downloads and its uploads
	['/settings/backup', 'GET', true, sellOnly, false, forbidden],
	['/settings/backup', 'POST', true, sellOnly, false, forbidden],
	['/settings/backup/download/x', 'GET', true, sellOnly, false, forbidden],
	['/settings/backup/upload', 'POST', true, sellOnly, false, forbidden],
	['/sellx', 'GET', true, sellOnly, false, forbidden],
	['/make', 'GET', true, sellOnly, false, forbidden],
	['/package', 'GET', true, sellOnly, false, forbidden],
	['/sessions', 'GET', true, sellOnly, false, forbidden],
	['/sales', 'GET', true, sellOnly, false, forbidden],
	['/sales/abc', 'POST', true, sellOnly, false, forbidden],
	['/reports/sales', 'GET', true, sellOnly, false, forbidden],
	['/reports/sales/booth', 'GET', true, sellOnly, false, forbidden],
	['/reports/sales/booth/abc', 'POST', true, sellOnly, false, forbidden],
	// Selling-only users never see orders or the calendar
	['/orders', 'GET', true, sellOnly, false, forbidden],
	['/orders/new', 'GET', true, sellOnly, false, forbidden],
	['/orders/new', 'POST', true, sellOnly, false, forbidden],
	['/orders/x', 'GET', true, sellOnly, false, forbidden],
	['/orders/x', 'POST', true, sellOnly, false, forbidden],
	['/orders/customers', 'GET', true, sellOnly, false, forbidden],
	['/calendar', 'GET', true, sellOnly, false, forbidden],
	// reports are Money-only, CSV included
	['/reports', 'GET', true, sellOnly, false, forbidden],
	['/reports/events', 'GET', true, sellOnly, false, forbidden],
	['/reports/orders', 'GET', true, sellOnly, false, forbidden],
	['/reports/products', 'GET', true, sellOnly, false, forbidden],
	['/reports/waste', 'GET', true, sellOnly, false, forbidden],
	['/reports/inventory', 'GET', true, sellOnly, false, forbidden],
	['/reports/tax', 'GET', true, sellOnly, false, forbidden],
	['/reports/expenses', 'GET', true, sellOnly, false, forbidden],
	['/reports/export', 'GET', true, sellOnly, false, forbidden],
	['/reports/export/sales', 'GET', true, sellOnly, false, forbidden],
	['/reports/export/sales', 'GET', true, all, true, redir('/unlock')],
	// keepalive
	['/keepalive', 'POST', true, all, false, allow],
	['/keepalive', 'POST', true, sellOnly, false, allow],
	['/keepalive', 'POST', true, all, true, redir('/unlock')],
	['/keepalive', 'POST', true, sellOnly, true, redir('/unlock')],
	['/keepalive', 'POST', true, null, false, redir('/login')],
	['/keepalive', 'POST', true, noPinAll, false, allow],
	['/keepalive', 'POST', true, noPinSellOnly, false, allow],
	['/keepalive', 'POST', true, noPinAll, true, redir('/unlock')],
	// rule 10
	['/', 'GET', true, all, false, allow],
	['/reports', 'GET', true, all, false, allow],
	['/settings/users', 'POST', true, all, false, allow],
	// the path is decided as SvelteKit routes it: encoded, doubled or unknown paths fail closed
	['/%65xpenses', 'GET', true, kitchenOnly, false, forbidden],
	['/%65xpenses/new', 'POST', true, kitchenOnly, false, forbidden],
	['/%73ettings/users', 'POST', true, kitchenOnly, false, forbidden],
	['//expenses', 'GET', true, kitchenOnly, false, forbidden],
	['/expenses/', 'GET', true, kitchenOnly, false, forbidden],
	['/zzz', 'GET', true, kitchenOnly, false, forbidden],
	['/zzz', 'GET', true, all, false, forbidden],
	['//', 'GET', true, all, false, forbidden],
	// open pages stay open to every user who isn't Selling-only
	['/more', 'GET', true, kitchenOnly, false, allow],
	['/account/pin', 'GET', true, kitchenOnly, false, allow],
	['/lock', 'POST', true, kitchenOnly, false, allow],
	['/logout', 'POST', true, kitchenOnly, false, allow],
	['/no-access', 'GET', true, kitchenOnly, false, allow],
	['/keepalive', 'POST', true, kitchenOnly, false, allow],
	['/health', 'GET', true, kitchenOnly, false, allow],
	['/manifest.webmanifest', 'GET', true, kitchenOnly, false, allow],
	// the locked sync exemption is only for users who can sell
	['/sell/sync', 'POST', true, kitchenOnly, true, redir('/unlock')]
];

it('decodePath decodes as SvelteKit does, and gives null for a malformed path', () => {
	expect(decodePath('/%65xpenses')).toBe('/expenses');
	expect(decodePath('/%73ettings/users')).toBe('/settings/users');
	expect(decodePath('/a%2540b')).toBe('/a%2540b');
	expect(decodePath('/caf%C3%A9')).toBe('/café');
	expect(decodePath('/%E0%A4%A')).toBeNull();
});

it.each(rows)(
	'%s %s hasOwner=%s user=%j locked=%s',
	(path, method, hasOwner, user, locked, expected) => {
		expect(decideAccess({ path, method, hasOwner, user, locked, selling: false })).toEqual(
			expected
		);
	}
);

describe('areas', () => {
	const at = (path: string, user: U, method = 'GET', selling = false) =>
		decideAccess({ path, method, hasOwner: true, user, locked: false, selling });

	it('a Kitchen-only user opens Kitchen pages, Home and More, and nothing else', () => {
		expect(at('/recipes', kitchenOnly)).toEqual(allow);
		expect(at('/expenses', kitchenOnly)).toEqual(forbidden);
		expect(at('/expenses/new', kitchenOnly, 'POST')).toEqual(forbidden);
		expect(at('/', kitchenOnly)).toEqual(allow);
		expect(at('/more', kitchenOnly)).toEqual(allow);
		expect(at('/login', kitchenOnly)).toEqual(redir('/'));
	});

	it('a Selling and Orders user in Selling mode exits through the PIN', () => {
		expect(at('/orders', sellOrders, 'GET', true)).toEqual(redir('/sell/exit?to=%2Forders'));
		expect(at('/sell', sellOrders, 'GET', true)).toEqual(allow);
	});

	it('a user who lost Selling is not trapped by a stale Selling mode', () => {
		const ordersOnly: U = { areas: ['orders'], hasPin: true };
		expect(at('/orders', ordersOnly, 'GET', true)).toEqual(allow);
	});

	it('a Selling-only user can open /account/password', () => {
		expect(at('/account/password', sellOnly)).toEqual(allow);
		expect(at('/account/password', sellOnly, 'POST')).toEqual(allow);
	});

	it('a Selling-only user is kept on /sell', () => {
		expect(at('/', sellOnly)).toEqual(redir('/sell'));
		expect(at('/orders', sellOnly)).toEqual(forbidden);
	});
});

describe('Selling mode', () => {
	const sell = (path: string, user: U = all, locked = false, method = 'GET') =>
		decideAccess({ path, method, hasOwner: true, user, locked, selling: true });

	it('a selling user is sent to /sell/exit from /', () => {
		expect(sell('/')).toEqual(redir('/sell/exit?to=%2F'));
		expect(sell('/reports')).toEqual(redir('/sell/exit?to=%2Freports'));
		expect(sell('/settings/users', all, false, 'POST')).toEqual(
			redir('/sell/exit?to=%2Fsettings%2Fusers')
		);
		expect(sell('/sellx')).toEqual(redir('/sell/exit?to=%2Fsellx'));
		expect(sell('/make/keepalive', all, false, 'POST')).toEqual(
			redir('/sell/exit?to=%2Fmake%2Fkeepalive')
		);
	});

	it('a selling user may open /sell/leftovers and /lock', () => {
		for (const p of ['/sell', '/sell/leftovers', '/sell/exit', '/lock', '/unlock', '/logout'])
			expect(sell(p)).toEqual(allow);
		expect(sell('/keepalive', all, false, 'POST')).toEqual(allow);
	});

	it('a locked selling user goes to /unlock first', () => {
		expect(sell('/', all, true)).toEqual(redir('/unlock'));
		expect(sell('/sell', all, true)).toEqual(redir('/unlock'));
	});

	it('Selling-only users are unchanged', () => {
		expect(sell('/sell', sellOnly)).toEqual(allow);
		expect(sell('/', sellOnly)).toEqual(redir('/sell'));
		expect(sell('/settings', sellOnly)).toEqual(forbidden);
	});
});

it('a locked session may POST /sell/sync, but a locked GET of /sell/sync still redirects to /unlock', () => {
	const at = (method: string, user: U, locked: boolean, selling = false) =>
		decideAccess({ path: '/sell/sync', method, hasOwner: true, user, locked, selling });
	expect(at('POST', all, true)).toEqual(allow);
	expect(at('POST', sellOnly, true)).toEqual(allow);
	expect(at('POST', all, true, true)).toEqual(allow);
	expect(at('GET', all, true)).toEqual(redir('/unlock'));
	expect(at('POST', null, false)).toEqual(redir('/login'));
	expect(at('POST', all, false)).toEqual(allow);
	expect(at('POST', sellOnly, false)).toEqual(allow);
	expect(
		decideAccess({
			path: '/sell/syncx',
			method: 'POST',
			hasOwner: true,
			user: all,
			locked: true,
			selling: false
		})
	).toEqual(redir('/unlock'));
	expect(
		decideAccess({
			path: '/sell',
			method: 'POST',
			hasOwner: true,
			user: all,
			locked: true,
			selling: false
		})
	).toEqual(redir('/unlock'));
});

it('cookieSecure', () => {
	expect(cookieSecure(new URL('http://192.168.1.5:3000'), false)).toBe(true);
	expect(cookieSecure(new URL('http://192.168.1.5:3000'), true)).toBe(false);
	expect(cookieSecure(new URL('http://localhost:3000'), false)).toBe(false);
	expect(cookieSecure(new URL('http://127.0.0.1:3000'), false)).toBe(false);
	expect(cookieSecure(new URL('https://x.example.com'), true)).toBe(true);
});

it('the manifest is public', () => {
	const at = (hasOwner: boolean, user: U, locked: boolean, selling: boolean) =>
		decideAccess({ path: '/manifest.webmanifest', method: 'GET', hasOwner, user, locked, selling });
	expect(at(false, null, false, false)).toEqual(allow);
	expect(at(true, null, false, false)).toEqual(allow);
	expect(at(true, all, true, false)).toEqual(allow);
	expect(at(true, all, false, true)).toEqual(allow);
	expect(at(true, sellOnly, false, false)).toEqual(allow);
	expect(at(true, noPinAll, false, false)).toEqual(allow);
});
