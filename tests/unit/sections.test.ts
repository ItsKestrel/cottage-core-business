import { isHttpError } from '@sveltejs/kit';
import { load } from '../../src/routes/(app)/[section]/+page';

const run = (section: string) =>
	(load as unknown as (e: unknown) => unknown)({ params: { section } });

describe('placeholder [section] load', () => {
	it('returns the title for a known section', () => {
		expect(run('reports')).toEqual({ title: 'Reports' });
	});
	it('no longer treats built sections as placeholders', () => {
		for (const built of [
			'inventory',
			'expenses',
			'expenses-new',
			'recipes',
			'prep',
			'batches',
			'batches-new',
			'orders',
			'orders-new',
			'calendar'
		]) {
			try {
				run(built);
				expect.unreachable();
			} catch (e) {
				expect(isHttpError(e) && e.status).toBe(404);
			}
		}
	});
	it('throws 404 for unknown params', () => {
		for (const bad of ['nope', 'toString', '__proto__']) {
			try {
				run(bad);
				expect.unreachable();
			} catch (e) {
				expect(isHttpError(e) && e.status).toBe(404);
			}
		}
	});
});
