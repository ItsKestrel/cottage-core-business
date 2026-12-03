import { cookieSecure, decideAccess } from '../../src/lib/server/auth/access';

type U = { role: 'owner' | 'helper'; hasPin: boolean } | null;
const owner: U = { role: 'owner', hasPin: true };
const helper: U = { role: 'helper', hasPin: true };
const noPinOwner: U = { role: 'owner', hasPin: false };
const noPinHelper: U = { role: 'helper', hasPin: false };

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
	['/setup', 'GET', true, owner, false, redir('/')],
	// restoring on a fresh install: only while no owner exists, then exactly like /setup
	['/setup/restore', 'GET', false, null, false, allow],
	['/setup/restore', 'POST', false, null, false, allow],
	['/setup/restore/upload', 'POST', false, null, false, allow],
	['/setup/restore', 'GET', true, null, false, redir('/login')],
	['/setup/restore', 'POST', true, null, false, redir('/login')],
	['/setup/restore', 'GET', true, owner, false, redir('/')],
	['/setup/restore/upload', 'POST', true, null, false, redir('/login')],
	// rule 4
	['/login', 'GET', true, null, false, allow],
	['/login', 'GET', true, owner, false, redir('/')],
	['/login', 'GET', true, helper, false, redir('/sell')],
	// rule 5
	['/', 'GET', true, null, false, redir('/login')],
	['/reports', 'GET', true, null, false, redir('/login')],
	['/logout', 'POST', true, null, false, redir('/login')],
	// rule 6
	['/logout', 'POST', true, owner, true, allow],
	['/logout', 'POST', true, noPinHelper, false, allow],
	// rule 7
	['/unlock', 'GET', true, owner, true, allow],
	['/reports', 'GET', true, owner, true, redir('/unlock')],
	['/sell', 'GET', true, helper, true, redir('/unlock')],
	// rule 8
	['/', 'GET', true, noPinOwner, false, redir('/account/pin')],
	['/account/pin', 'GET', true, noPinOwner, false, allow],
	['/sell', 'GET', true, noPinHelper, false, redir('/account/pin')],
	// rule 9
	['/sell', 'GET', true, helper, false, allow],
	['/sell/cart', 'POST', true, helper, false, allow],
	['/lock', 'POST', true, helper, false, allow],
	['/unlock', 'GET', true, helper, false, allow],
	['/account/pin', 'GET', true, helper, false, allow],
	['/', 'GET', true, helper, false, redir('/sell')],
	['/settings', 'GET', true, helper, false, forbidden],
	['/settings/users', 'POST', true, helper, false, forbidden],
	['/settings/selling', 'GET', true, helper, false, forbidden],
	['/settings/selling', 'POST', true, helper, false, forbidden],
	// backups are owner-only: the page, its downloads and its uploads
	['/settings/backup', 'GET', true, helper, false, forbidden],
	['/settings/backup', 'POST', true, helper, false, forbidden],
	['/settings/backup/download/x', 'GET', true, helper, false, forbidden],
	['/settings/backup/upload', 'POST', true, helper, false, forbidden],
	['/sellx', 'GET', true, helper, false, forbidden],
	['/make', 'GET', true, helper, false, forbidden],
	['/package', 'GET', true, helper, false, forbidden],
	['/sessions', 'GET', true, helper, false, forbidden],
	['/sales', 'GET', true, helper, false, forbidden],
	['/sales/abc', 'POST', true, helper, false, forbidden],
	['/reports/sales', 'GET', true, helper, false, forbidden],
	['/reports/sales/booth', 'GET', true, helper, false, forbidden],
	['/reports/sales/booth/abc', 'POST', true, helper, false, forbidden],
	// helpers never see orders or the calendar
	['/orders', 'GET', true, helper, false, forbidden],
	['/orders/new', 'GET', true, helper, false, forbidden],
	['/orders/new', 'POST', true, helper, false, forbidden],
	['/orders/x', 'GET', true, helper, false, forbidden],
	['/orders/x', 'POST', true, helper, false, forbidden],
	['/orders/customers', 'GET', true, helper, false, forbidden],
	['/calendar', 'GET', true, helper, false, forbidden],
	// reports are owner-only, CSV included
	['/reports', 'GET', true, helper, false, forbidden],
	['/reports/events', 'GET', true, helper, false, forbidden],
	['/reports/orders', 'GET', true, helper, false, forbidden],
	['/reports/products', 'GET', true, helper, false, forbidden],
	['/reports/waste', 'GET', true, helper, false, forbidden],
	['/reports/inventory', 'GET', true, helper, false, forbidden],
	['/reports/tax', 'GET', true, helper, false, forbidden],
	['/reports/expenses', 'GET', true, helper, false, forbidden],
	['/reports/export', 'GET', true, helper, false, forbidden],
	['/reports/export/sales', 'GET', true, helper, false, forbidden],
	['/reports/export/sales', 'GET', true, owner, true, redir('/unlock')],
	// keepalive
	['/keepalive', 'POST', true, owner, false, allow],
	['/keepalive', 'POST', true, helper, false, allow],
	['/keepalive', 'POST', true, owner, true, redir('/unlock')],
	['/keepalive', 'POST', true, helper, true, redir('/unlock')],
	['/keepalive', 'POST', true, null, false, redir('/login')],
	['/keepalive', 'POST', true, noPinOwner, false, allow],
	['/keepalive', 'POST', true, noPinHelper, false, allow],
	['/keepalive', 'POST', true, noPinOwner, true, redir('/unlock')],
	// rule 10
	['/', 'GET', true, owner, false, allow],
	['/reports', 'GET', true, owner, false, allow],
	['/settings/users', 'POST', true, owner, false, allow]
];

it.each(rows)(
	'%s %s hasOwner=%s user=%j locked=%s',
	(path, method, hasOwner, user, locked, expected) => {
		expect(decideAccess({ path, method, hasOwner, user, locked, selling: false })).toEqual(
			expected
		);
	}
);

describe('Selling mode', () => {
	const sell = (path: string, user: U = owner, locked = false, method = 'GET') =>
		decideAccess({ path, method, hasOwner: true, user, locked, selling: true });

	it('a selling owner is sent to /sell/exit from /', () => {
		expect(sell('/')).toEqual(redir('/sell/exit?to=%2F'));
		expect(sell('/reports')).toEqual(redir('/sell/exit?to=%2Freports'));
		expect(sell('/settings/users', owner, false, 'POST')).toEqual(
			redir('/sell/exit?to=%2Fsettings%2Fusers')
		);
		expect(sell('/sellx')).toEqual(redir('/sell/exit?to=%2Fsellx'));
		expect(sell('/make/keepalive', owner, false, 'POST')).toEqual(
			redir('/sell/exit?to=%2Fmake%2Fkeepalive')
		);
	});

	it('a selling owner may open /sell/leftovers and /lock', () => {
		for (const p of ['/sell', '/sell/leftovers', '/sell/exit', '/lock', '/unlock', '/logout'])
			expect(sell(p)).toEqual(allow);
		expect(sell('/keepalive', owner, false, 'POST')).toEqual(allow);
	});

	it('a locked selling owner goes to /unlock first', () => {
		expect(sell('/', owner, true)).toEqual(redir('/unlock'));
		expect(sell('/sell', owner, true)).toEqual(redir('/unlock'));
	});

	it('helpers are unchanged', () => {
		expect(sell('/sell', helper)).toEqual(allow);
		expect(sell('/', helper)).toEqual(redir('/sell'));
		expect(sell('/settings', helper)).toEqual(forbidden);
	});
});

it('a locked session may POST /sell/sync, but a locked GET of /sell/sync still redirects to /unlock', () => {
	const at = (method: string, user: U, locked: boolean, selling = false) =>
		decideAccess({ path: '/sell/sync', method, hasOwner: true, user, locked, selling });
	expect(at('POST', owner, true)).toEqual(allow);
	expect(at('POST', helper, true)).toEqual(allow);
	expect(at('POST', owner, true, true)).toEqual(allow);
	expect(at('GET', owner, true)).toEqual(redir('/unlock'));
	expect(at('POST', null, false)).toEqual(redir('/login'));
	expect(at('POST', owner, false)).toEqual(allow);
	expect(at('POST', helper, false)).toEqual(allow);
	expect(
		decideAccess({
			path: '/sell/syncx',
			method: 'POST',
			hasOwner: true,
			user: owner,
			locked: true,
			selling: false
		})
	).toEqual(redir('/unlock'));
	expect(
		decideAccess({
			path: '/sell',
			method: 'POST',
			hasOwner: true,
			user: owner,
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
	expect(at(true, owner, true, false)).toEqual(allow);
	expect(at(true, owner, false, true)).toEqual(allow);
	expect(at(true, helper, false, false)).toEqual(allow);
	expect(at(true, noPinOwner, false, false)).toEqual(allow);
});
