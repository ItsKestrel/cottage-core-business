// A flash is stored with the part of the app it is for, so only a page under that path takes it:
// a note left for an order is never taken by a Make page that happens to load first.

/** Whether `pathname` is `path` or a page under it. */
export const isUnderPath = (pathname: string, path: string) =>
	path === '/' || pathname === path || pathname.startsWith(path.replace(/\/$/, '') + '/');

/** The stored form of a flash: its path and value together. */
export const encodeFlash = (value: string, path: string) => JSON.stringify({ path, value });

/**
 * A stored flash as seen from the page at `pathname`: its value when the page is under its path,
 * `'elsewhere'` when it is for another part of the app (leave it), or null when unreadable.
 */
export function decodeFlash(raw: string, pathname: string): { value: string } | 'elsewhere' | null {
	try {
		const v: unknown = JSON.parse(raw);
		if (!v || typeof v !== 'object') return null;
		const { path, value } = v as Record<string, unknown>;
		if (typeof path !== 'string' || typeof value !== 'string') return null;
		return isUnderPath(pathname, path) ? { value } : 'elsewhere';
	} catch {
		return null;
	}
}
