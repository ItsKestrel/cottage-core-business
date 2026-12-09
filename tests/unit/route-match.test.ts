import { isUnder, matchRoute } from '../../src/lib/backend/route-match';

const ids = [
	'/',
	'/(app)/orders',
	'/(app)/orders/[id]',
	'/(app)/orders/new',
	'/(app)/orders/[id]/edit',
	'/make/[recipeId]',
	'/make/[recipeId]/session'
];

describe('matchRoute', () => {
	it('matches a param segment and returns its value', () => {
		expect(matchRoute('/orders/abc', ids)).toEqual({
			routeId: '/(app)/orders/[id]',
			params: { id: 'abc' }
		});
	});

	it('prefers a static segment over a param', () => {
		expect(matchRoute('/orders/new', ids)).toEqual({ routeId: '/(app)/orders/new', params: {} });
		// Whatever order the ids come in.
		expect(matchRoute('/orders/new', [...ids].reverse())?.routeId).toBe('/(app)/orders/new');
	});

	it('matches nested params', () => {
		expect(matchRoute('/make/r1/session', ids)).toEqual({
			routeId: '/make/[recipeId]/session',
			params: { recipeId: 'r1' }
		});
		expect(matchRoute('/orders/o1/edit', ids)?.routeId).toBe('/(app)/orders/[id]/edit');
	});

	it('matches the root and a group index', () => {
		expect(matchRoute('/', ids)).toEqual({ routeId: '/', params: {} });
		expect(matchRoute('/orders', ids)?.routeId).toBe('/(app)/orders');
	});

	it('gives null for an unknown path', () => {
		expect(matchRoute('/nowhere', ids)).toBeNull();
		expect(matchRoute('/orders/a/b/c', ids)).toBeNull();
	});

	it('decodes params', () => {
		expect(matchRoute('/orders/a%20b', ids)?.params).toEqual({ id: 'a b' });
		expect(matchRoute('/orders/a%2Fb', ids)?.params).toEqual({ id: 'a/b' });
	});

	it('gives null for a malformed escape', () => {
		expect(matchRoute('/orders/%E0%A4%A', ids)).toBeNull();
	});
});

describe('isUnder', () => {
	it('is true for the route itself and the layouts above it', () => {
		expect(isUnder('/(app)/orders/[id]/edit', '/(app)/orders/[id]/edit')).toBe(true);
		expect(isUnder('/(app)/orders/[id]/edit', '/(app)/orders')).toBe(true);
		expect(isUnder('/(app)/orders/[id]/edit', '/(app)')).toBe(true);
		expect(isUnder('/make/[recipeId]', '/')).toBe(true);
	});

	it('is false outside the layout, groups included', () => {
		expect(isUnder('/make/[recipeId]', '/(app)')).toBe(false);
		expect(isUnder('/makeup', '/make')).toBe(false);
		expect(isUnder('/(app)/orders', '/(app)/orders/[id]')).toBe(false);
	});
});
