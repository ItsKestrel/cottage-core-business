export type Theme = 'light' | 'dark';

export const THEME_COOKIE = 'theme';

export function parseTheme(value: string | undefined | null): Theme {
	return value === 'dark' ? 'dark' : 'light';
}

export function themeCookie(t: Theme): string {
	return `${THEME_COOKIE}=${t}; Path=/; Max-Age=31536000; SameSite=Lax`;
}
