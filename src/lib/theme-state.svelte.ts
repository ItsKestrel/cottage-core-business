import { platform } from './impl/platform';
import { THEME_COOKIE } from './theme';

// One state for every ThemeToggle on the page, so flipping one updates the others.
export const themeState = $state({ dark: false, ready: false });

/** Read the theme the server rendered into <html>, once, on first client use. */
export function initThemeState() {
	if (themeState.ready) return;
	themeState.dark = document.documentElement.dataset.theme === 'dark';
	themeState.ready = true;
}

export function flipTheme() {
	initThemeState();
	themeState.dark = !themeState.dark;
	const t = themeState.dark ? 'dark' : 'light';
	document.documentElement.dataset.theme = t;
	platform.setPref(THEME_COOKIE, t);
}
