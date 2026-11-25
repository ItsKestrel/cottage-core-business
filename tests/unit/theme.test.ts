import { describe, expect, it } from 'vitest';
import { parseTheme, themeCookie } from '../../src/lib/theme';

describe('theme', () => {
	it('parses dark only when exact', () => {
		expect(parseTheme('dark')).toBe('dark');
		for (const v of ['light', undefined, null, 'DARK', 'x']) expect(parseTheme(v)).toBe('light');
	});
	it('builds the cookie', () => {
		expect(themeCookie('dark')).toBe('theme=dark; Path=/; Max-Age=31536000; SameSite=Lax');
	});
});
