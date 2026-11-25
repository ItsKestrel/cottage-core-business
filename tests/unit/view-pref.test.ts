import { afterEach, describe, expect, it } from 'vitest';
import { readViewPref, writeViewPref } from '../../src/lib/view-pref';

const g = globalThis as { localStorage?: unknown };

function stubStorage(init: Record<string, string> = {}) {
	const data = new Map(Object.entries(init));
	g.localStorage = {
		getItem: (k: string) => data.get(k) ?? null,
		setItem: (k: string, v: string) => void data.set(k, v)
	};
	return data;
}

afterEach(() => {
	delete g.localStorage;
});

describe('view pref', () => {
	it('is list when nothing is stored', () => {
		stubStorage();
		expect(readViewPref()).toBe('list');
	});

	it('reads back what was written, under recipeEditorView', () => {
		const data = stubStorage();
		writeViewPref('grouped');
		expect(data.get('recipeEditorView')).toBe('grouped');
		expect(readViewPref()).toBe('grouped');
		writeViewPref('list');
		expect(readViewPref()).toBe('list');
	});

	it('treats a bad value as list', () => {
		stubStorage({ recipeEditorView: 'tiles' });
		expect(readViewPref()).toBe('list');
	});

	it('survives storage that is missing or throws', () => {
		expect(readViewPref()).toBe('list');
		expect(() => writeViewPref('grouped')).not.toThrow();
		g.localStorage = {
			getItem: () => {
				throw new Error('blocked');
			},
			setItem: () => {
				throw new Error('blocked');
			}
		};
		expect(readViewPref()).toBe('list');
		expect(() => writeViewPref('grouped')).not.toThrow();
	});
});
