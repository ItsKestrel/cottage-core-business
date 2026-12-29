import { flipTheme, themeState } from '../../src/lib/theme-state.svelte';
import { platform } from '../../src/lib/impl/platform';
import { themeCookie } from '../../src/lib/theme';
import { VIEW_COOKIE, writeViewPref } from '../../src/lib/view-pref';

describe("the web's platform", () => {
	afterEach(() => vi.unstubAllGlobals());

	it('has no scanner, photo picker, file saver or lock of its own, and is not single-user', () => {
		expect(platform).toMatchObject({
			scan: null,
			pickPhoto: null,
			saveFile: null,
			lock: null,
			singleUser: false
		});
	});

	it('setPref writes the same theme cookie as before', () => {
		const doc = { cookie: '', documentElement: { dataset: {} as Record<string, string> } };
		vi.stubGlobal('document', doc);
		platform.setPref('theme', 'dark');
		expect(doc.cookie).toBe(themeCookie('dark'));
		expect(doc.cookie).toBe('theme=dark; Path=/; Max-Age=31536000; SameSite=Lax');
		themeState.ready = false;
		flipTheme();
		expect(doc.cookie).toBe(themeCookie('dark'));
	});

	it('setPref writes the recipe view cookie with the same name, life and reach as before', () => {
		const doc = { cookie: '' };
		vi.stubGlobal('document', doc);
		writeViewPref('grouped');
		const [pair, ...attributes] = doc.cookie.split('; ');
		expect(pair).toBe(`${VIEW_COOKIE}=grouped`);
		expect(attributes.sort()).toEqual(['Max-Age=31536000', 'Path=/', 'SameSite=Lax']);
	});

	it('a blocked cookie is ignored', () => {
		vi.stubGlobal('document', {
			set cookie(_: string) {
				throw new Error('blocked');
			}
		});
		expect(() => platform.setPref('theme', 'dark')).not.toThrow();
	});

	it('hasPref reads a cookie by its exact name', () => {
		vi.stubGlobal('document', { cookie: 'xrecipeView=list; theme=dark' });
		expect(platform.hasPref('recipeView')).toBe(false);
		expect(platform.hasPref('theme')).toBe(true);
		vi.stubGlobal('document', { cookie: 'theme=dark; recipeView=' });
		expect(platform.hasPref('recipeView')).toBe(true);
	});
});
