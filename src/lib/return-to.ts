const PAGE = /^\/make(?:\/([A-Za-z0-9_-]+)(\/session)?)?$/;
const SESSION_KEYS = new Set(['from', 'batches', 'lot']);
const VALUE = /^[A-Za-z0-9_.:/ ½⅓⅔¼¾⅛⅜⅝⅞⅕⅖⅗⅘⅙⅚-]{0,80}$/;

/**
 * Where to send someone after unlocking, only ever a Make page: the recipe picker, a starting
 * screen, or a making session with its start (from, batches, lot). The result is the target
 * re-encoded, so it can be used as a Location as it is. Anything else, including off-origin and
 * path tricks, is null (go Home).
 */
export function safeMakeReturn(raw: unknown): string | null {
	if (typeof raw !== 'string' || raw.length > 1000) return null;
	const q = raw.indexOf('?');
	const path = q < 0 ? raw : raw.slice(0, q);
	const m = PAGE.exec(path);
	if (!m || m[1] === 'keepalive') return null;
	// Only a session's start is kept; a starting screen's one-off query (?made=) isn't.
	if (q < 0 || !m[2]) return path;
	const params = new URLSearchParams(raw.slice(q + 1));
	for (const [k, v] of params) if (!SESSION_KEYS.has(k) || !VALUE.test(v)) return null;
	const query = params.toString();
	return query ? `${path}?${query}` : path;
}

/** The current Make page as a return target, or null off Make pages. */
export function makeReturnOf(pathname: string, search: string): string | null {
	return safeMakeReturn(pathname + search);
}

/** `/unlock` with the return target when there is one. */
export function unlockUrl(target: string | null): string {
	return target ? `/unlock?returnTo=${encodeURIComponent(target)}` : '/unlock';
}

/** Control characters or a backslash, which browsers may read as a slash. */
const unsafeChar = (s: string) =>
	[...s].some((c) => c === '\\' || c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f);
const isSellPath = (p: string) => p === '/sell' || p.startsWith('/sell/');

/**
 * Where to go after leaving Selling mode: a same-origin path outside /sell, re-encoded so it can
 * be used as a Location as it is. Off-origin targets, path tricks and anything under /sell are
 * null (go Home).
 */
export function safeExitTarget(raw: unknown): string | null {
	if (typeof raw !== 'string' || raw.length > 1000) return null;
	if (!raw.startsWith('/') || raw.startsWith('//') || unsafeChar(raw)) return null;
	// No dot segments, plain or encoded: normalizing `/.//evil.com` would yield `//evil.com`.
	const q = raw.search(/[?#]/);
	const rawPath = q < 0 ? raw : raw.slice(0, q);
	let rawDecoded: string;
	try {
		rawDecoded = decodeURIComponent(rawPath);
	} catch {
		return null;
	}
	if (unsafeChar(rawDecoded) || rawDecoded.split('/').some((s) => s === '.' || s === '..'))
		return null;
	let url: URL;
	try {
		url = new URL(raw, 'http://x');
	} catch {
		return null;
	}
	if (url.origin !== 'http://x' || url.hash) return null;
	let decoded: string;
	try {
		decoded = decodeURIComponent(url.pathname);
	} catch {
		return null;
	}
	// Re-check what is actually returned: it must never be protocol-relative.
	if (/^\/[/\\]/.test(url.pathname) || /^\/[/\\]/.test(decoded)) return null;
	if (isSellPath(url.pathname) || isSellPath(decoded)) return null;
	return url.pathname + url.search;
}
