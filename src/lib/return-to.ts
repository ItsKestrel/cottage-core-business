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
