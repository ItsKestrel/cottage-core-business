import { describe, expect, it } from 'vitest';
import { groupRecipes } from '../../src/lib/recipe-groups';

const cats = [
	{ id: 'b', name: 'Breads' },
	{ id: 'c', name: 'Cookies' },
	{ id: 'd', name: 'Dips' }
];
const r = (name: string, categoryId: string | null) => ({ name, categoryId });

describe('groupRecipes', () => {
	it('orders groups by category order and skips empty ones', () => {
		const groups = groupRecipes([r('Oat', 'c'), r('Rye', 'b')], cats);
		expect(groups.map((g) => g.name)).toEqual(['Breads', 'Cookies']);
		expect(groups.map((g) => g.anchor)).toEqual(['cat-b', 'cat-c']);
		expect(groups.map((g) => g.id)).toEqual(['b', 'c']);
	});

	it('puts null and archived-category recipes under No category, last', () => {
		const groups = groupRecipes([r('Loose', null), r('Old', 'gone'), r('Rye', 'b')], cats);
		expect(groups.map((g) => g.name)).toEqual(['Breads', 'No category']);
		const last = groups[1];
		expect(last.id).toBe('');
		expect(last.anchor).toBe('no-category');
		expect(last.recipes.map((x) => x.name)).toEqual(['Loose', 'Old']);
	});

	it('sorts recipes A to Z within a group', () => {
		const groups = groupRecipes([r('rye', 'b'), r('Bagel', 'b'), r('Challah', 'b')], cats);
		expect(groups[0].recipes.map((x) => x.name)).toEqual(['Bagel', 'Challah', 'rye']);
	});

	it('no categories: one unnamed group', () => {
		const groups = groupRecipes([r('b', null), r('A', 'x')], []);
		expect(groups).toHaveLength(1);
		expect(groups[0].name).toBe('');
		expect(groups[0].recipes.map((x) => x.name)).toEqual(['A', 'b']);
	});
});
