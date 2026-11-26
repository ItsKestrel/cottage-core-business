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
	['/sellx', 'GET', true, helper, false, forbidden],
	['/prep', 'GET', true, helper, false, forbidden],
	['/prep/new', 'GET', true, helper, false, forbidden],
	['/prep/new', 'POST', true, helper, false, forbidden],
	['/batches', 'GET', true, helper, false, forbidden],
	['/batches/new', 'GET', true, helper, false, forbidden],
	['/batches/new', 'POST', true, helper, false, forbidden],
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
		expect(decideAccess({ path, method, hasOwner, user, locked })).toEqual(expected);
	}
);

it('cookieSecure', () => {
	expect(cookieSecure(new URL('http://192.168.1.5:3000'), false)).toBe(true);
	expect(cookieSecure(new URL('http://192.168.1.5:3000'), true)).toBe(false);
	expect(cookieSecure(new URL('http://localhost:3000'), false)).toBe(false);
	expect(cookieSecure(new URL('http://127.0.0.1:3000'), false)).toBe(false);
	expect(cookieSecure(new URL('https://x.ts.net'), true)).toBe(true);
});
