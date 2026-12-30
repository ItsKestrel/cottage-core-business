import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import {
	AREAS,
	OPEN_SEGMENTS,
	areaOfPath,
	areasText,
	isOpenPath,
	isSellingOnly,
	landingPath,
	pageName,
	parseAreas
} from '../../src/lib/areas';

it.each([
	['/sell', 'selling'],
	['/sell/sync', 'selling'],
	['/orders', 'orders'],
	['/calendar', 'orders'],
	['/events', 'orders'],
	['/recipes', 'kitchen'],
	['/make', 'kitchen'],
	['/sessions', 'kitchen'],
	['/package', 'kitchen'],
	['/products', 'kitchen'],
	['/inventory', 'inventory'],
	['/inventory/count', 'inventory'],
	['/expenses', 'money'],
	['/sales', 'money'],
	['/reports', 'money'],
	['/settings', 'admin'],
	['/settings/users', 'admin'],
	['/', null],
	['/more', null]
])('areaOfPath(%s) is %s', (path, area) => {
	expect(areaOfPath(path)).toBe(area);
});

// Access fails closed: a first segment that is neither in an area nor open is refused, so every
// route folder must be one or the other.
it('every top-level route is in an area or open, and every open segment is a route', () => {
	const folders = (dir: string) =>
		readdirSync(resolve(process.cwd(), dir), { withFileTypes: true })
			.filter((d) => d.isDirectory() && !d.name.startsWith('('))
			.map((d) => d.name);
	// /api/load and /api/action are checked as the page each request acts for, never as /api,
	// so /api itself stays refused. /sync takes a connected device's token and never a session,
	// so it is refused here too.
	const pages = [...folders('src/routes'), ...folders('src/routes/(app)')].filter(
		(p) => p !== 'api' && p !== 'sync'
	);
	expect(pages.length).toBeGreaterThan(10);
	for (const p of ['/api', '/sync']) expect(areaOfPath(p) ?? isOpenPath(p)).toBe(false);
	for (const p of pages) expect(areaOfPath(`/${p}`) !== null || isOpenPath(`/${p}`), p).toBe(true);
	for (const seg of OPEN_SEGMENTS) {
		expect(pages, seg).toContain(seg);
		expect(areaOfPath(`/${seg}`), seg).toBeNull();
	}
});

it('isOpenPath', () => {
	expect(isOpenPath('/')).toBe(true);
	expect(isOpenPath('/more')).toBe(true);
	expect(isOpenPath('/account/pin')).toBe(true);
	expect(isOpenPath('//')).toBe(false);
	expect(isOpenPath('//expenses')).toBe(false);
	expect(isOpenPath('/zzz')).toBe(false);
	expect(isOpenPath('/expenses')).toBe(false);
	expect(isOpenPath('/%6Dore')).toBe(false);
});

it('parseAreas keeps known ids, in order, once', () => {
	expect(parseAreas('["admin","bogus","selling","admin"]')).toEqual(['selling', 'admin']);
	expect(parseAreas(['money', 'kitchen'])).toEqual(['kitchen', 'money']);
	expect(parseAreas('not json')).toEqual([]);
	expect(parseAreas(null)).toEqual([]);
});

it('isSellingOnly', () => {
	expect(isSellingOnly(['selling'])).toBe(true);
	expect(isSellingOnly(['selling', 'orders'])).toBe(false);
	expect(isSellingOnly(['kitchen'])).toBe(false);
});

it('landingPath', () => {
	expect(landingPath(['selling'])).toBe('/sell');
	expect(landingPath(['kitchen'])).toBe('/');
	expect(landingPath([...AREAS])).toBe('/');
});

it('areasText', () => {
	expect(areasText(AREAS)).toBe('Everything · Admin');
	expect(areasText(['selling', 'orders', 'kitchen'])).toBe('Selling, Orders, Kitchen');
});

it('pageName', () => {
	expect(pageName('/expenses/new')).toBe('Expenses');
	expect(pageName('/sessions/x')).toBe('Make sessions');
	expect(pageName('/sell')).toBe('Selling');
});
