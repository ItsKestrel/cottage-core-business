/** The recipe editor's ingredient view, remembered on this device for the whole app. */
export type ViewPref = 'list' | 'grouped';

const KEY = 'recipeEditorView';

/** The stored view, or 'list' when there is none, it is bad, or storage is unavailable. */
export function readViewPref(): ViewPref {
	try {
		return globalThis.localStorage?.getItem(KEY) === 'grouped' ? 'grouped' : 'list';
	} catch {
		return 'list';
	}
}

/** Remembers the view. Storage that is missing, full or blocked is ignored. */
export function writeViewPref(v: ViewPref): void {
	try {
		globalThis.localStorage?.setItem(KEY, v);
	} catch {
		// Not remembered; the view still switches.
	}
}
