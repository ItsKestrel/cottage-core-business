const BAKE_RETURN = /^\/bake\/[A-Za-z0-9_-]+(\?batches=[0-9.\/ ½⅓⅔¼¾⅛⅜⅝⅞⅕⅖⅗⅘⅙⅚-]*)?$/;

/**
 * Where to send someone after unlocking, only ever a baking-view page (an id and an optional
 * batches query). Anything else, including off-origin and path tricks, is null (go Home).
 */
export function safeBakeReturn(raw: unknown): string | null {
	if (typeof raw !== 'string' || raw.length > 200) return null;
	return BAKE_RETURN.test(raw) ? raw : null;
}

/** The current baking page as a return target (batches decoded), or null off the baking view. */
export function bakeReturnOf(pathname: string, search: string): string | null {
	const batches = new URLSearchParams(search).get('batches');
	return safeBakeReturn(batches === null ? pathname : `${pathname}?batches=${batches}`);
}

/** The Location to redirect to for a safe target: the batches value is re-encoded. */
export function bakeLocation(safe: string): string {
	const i = safe.indexOf('?batches=');
	return i < 0 ? safe : `${safe.slice(0, i)}?batches=${encodeURIComponent(safe.slice(i + 9))}`;
}

/** `/unlock` with the return target when there is one. */
export function unlockUrl(target: string | null): string {
	return target ? `/unlock?returnTo=${encodeURIComponent(target)}` : '/unlock';
}
