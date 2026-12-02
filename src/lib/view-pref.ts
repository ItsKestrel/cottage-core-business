/** The recipe editor's ingredient view, remembered on this device for the whole app. */
export type ViewPref = 'list' | 'grouped';

/** A cookie, so the server can draw the remembered view with no flash. */
export const VIEW_COOKIE = 'recipeView';
const LEGACY_KEY = 'recipeEditorView';

/** 'grouped' is Grouped; anything else, including nothing, is List. */
export function parseViewPref(v: string | undefined | null): ViewPref {
	return v === 'grouped' ? 'grouped' : 'list';
}

/** Remembers the view. A blocked cookie is ignored; the view still switches. */
export function writeViewPref(v: ViewPref): void {
	try {
		document.cookie = `${VIEW_COOKIE}=${v}; Max-Age=31536000; Path=/; SameSite=Lax`;
	} catch {
		// Not remembered.
	}
}

/** The view an older version stored in localStorage, or null when there is none. */
export function legacyViewPref(): ViewPref | null {
	try {
		const v = globalThis.localStorage?.getItem(LEGACY_KEY);
		return v == null ? null : parseViewPref(v);
	} catch {
		return null;
	}
}
