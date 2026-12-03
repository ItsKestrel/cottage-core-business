import { load } from '../../src/routes/no-access/+page.server';

const run = (path: string, areas: string[]) =>
	(() => {
		try {
			(load as unknown as (e: unknown) => unknown)({
				locals: { user: { areas } },
				url: new URL(`http://localhost/no-access?path=${encodeURIComponent(path)}`)
			});
			return null;
		} catch (e) {
			return e as { status: number; location?: string; body?: Record<string, unknown> };
		}
	})();

it('a Selling-only user is refused a page with no area, with a way back to Selling', () => {
	expect(run('/more', ['selling'])).toMatchObject({
		status: 403,
		body: { message: "You don't have access to this", back: { href: '/sell', label: 'Selling' } }
	});
	expect(run('/more', ['selling'])?.body?.detail).toBeUndefined();
});

it('a page outside the areas is refused with its detail line', () => {
	expect(run('/expenses', ['kitchen'])).toMatchObject({
		status: 403,
		body: { detail: expect.stringContaining('Expenses is part of Money') }
	});
});

it('a page the user can open is sent home instead', () => {
	expect(run('/more', ['kitchen'])).toMatchObject({ status: 303, location: '/' });
	expect(run('/recipes', ['kitchen'])).toMatchObject({ status: 303, location: '/' });
});

it('a path in no area and not open is refused, as the hook refuses it', () => {
	for (const path of ['/zzz', '//expenses'])
		expect(run(path, ['kitchen']), path).toMatchObject({
			status: 403,
			body: { message: "You don't have access to this", back: { href: '/', label: 'Home' } }
		});
});
