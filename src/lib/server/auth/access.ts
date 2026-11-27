export type Access = { kind: 'allow' } | { kind: 'redirect'; to: string } | { kind: 'forbidden' };

const ALLOW: Access = { kind: 'allow' };
const redirect = (to: string): Access => ({ kind: 'redirect', to });

const is = (path: string, base: string) => path === base || path.startsWith(base + '/');

export function decideAccess(input: {
	path: string;
	method: string;
	hasOwner: boolean;
	user: { role: 'owner' | 'helper'; hasPin: boolean } | null;
	locked: boolean;
	/** The session is in Selling mode (an owner opened /sell and has not exited with the PIN). */
	selling: boolean;
}): Access {
	const { path, hasOwner, user, locked, selling } = input;

	if (is(path, '/health')) return ALLOW;

	if (!hasOwner) return is(path, '/setup') ? ALLOW : redirect('/setup');
	if (is(path, '/setup')) return redirect(user ? '/' : '/login');

	if (is(path, '/login')) {
		if (!user) return ALLOW;
		return redirect(user.role === 'owner' ? '/' : '/sell');
	}
	if (!user) return redirect('/login');

	if (is(path, '/logout')) return ALLOW;

	if (locked) return is(path, '/unlock') ? ALLOW : redirect('/unlock');
	// Before the PIN gate: a user still setting a PIN must not be bounced by the ping.
	if (is(path, '/keepalive')) return ALLOW;
	if (!user.hasPin) return is(path, '/account/pin') ? ALLOW : redirect('/account/pin');

	if (user.role === 'helper') {
		if (is(path, '/sell') || is(path, '/lock') || is(path, '/unlock') || is(path, '/account/pin'))
			return ALLOW;
		if (path === '/') return redirect('/sell');
		return { kind: 'forbidden' };
	}
	// Selling mode keeps the device on /sell until the PIN is given at /sell/exit.
	if (
		selling &&
		!(is(path, '/sell') || is(path, '/lock') || is(path, '/unlock') || is(path, '/logout'))
	)
		return redirect(`/sell/exit?to=${encodeURIComponent(path)}`);
	return ALLOW;
}

export function cookieSecure(url: URL, allowInsecureHttp: boolean): boolean {
	if (url.protocol !== 'http:') return true;
	if (url.hostname === 'localhost' || url.hostname === '127.0.0.1') return false;
	return !allowInsecureHttp;
}
