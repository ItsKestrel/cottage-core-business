import { afterEach, describe, expect, it } from 'vitest';
import { legacyViewPref, parseViewPref, writeViewPref } from '../../src/lib/view-pref';

const g = globalThis as { document?: unknown; localStorage?: unknown };

afterEach(() => {
	delete g.document;
	delete g.localStorage;
});

describe('parseViewPref', () => {
	it('reads grouped', () => {
		expect(parseViewPref('grouped')).toBe('grouped');
	});

	it('is list for list, nothing or junk', () => {
		expect(parseViewPref('list')).toBe('list');
		expect(parseViewPref(undefined)).toBe('list');
		expect(parseViewPref(null)).toBe('list');
		expect(parseViewPref('junk')).toBe('list');
	});
});

describe('writeViewPref', () => {
	it('writes the recipeView cookie for a year', () => {
		const doc = { cookie: '' };
		g.document = doc;
		writeViewPref('grouped');
		expect(doc.cookie).toBe('recipeView=grouped; Max-Age=31536000; Path=/; SameSite=Lax');
		writeViewPref('list');
		expect(doc.cookie).toBe('recipeView=list; Max-Age=31536000; Path=/; SameSite=Lax');
	});

	it('survives a missing document', () => {
		expect(() => writeViewPref('grouped')).not.toThrow();
	});
});

describe('legacyViewPref', () => {
	it('reads the old localStorage key', () => {
		g.localStorage = { getItem: (k: string) => (k === 'recipeEditorView' ? 'grouped' : null) };
		expect(legacyViewPref()).toBe('grouped');
		g.localStorage = { getItem: () => 'tiles' };
		expect(legacyViewPref()).toBe('list');
	});

	it('is null when nothing is stored or storage throws', () => {
		g.localStorage = { getItem: () => null };
		expect(legacyViewPref()).toBeNull();
		g.localStorage = {
			getItem: () => {
				throw new Error('blocked');
			}
		};
		expect(legacyViewPref()).toBeNull();
	});
});
