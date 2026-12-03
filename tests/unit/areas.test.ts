import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import {
	AREAS,
	areaOfPath,
	areasText,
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

it('every (app) page belongs to an area, except More', () => {
	const dir = resolve(process.cwd(), 'src/routes/(app)');
	const pages = readdirSync(dir, { withFileTypes: true })
		.filter((d) => d.isDirectory() && d.name !== 'more')
		.map((d) => d.name);
	expect(pages.length).toBeGreaterThan(0);
	for (const p of pages) expect(areaOfPath(`/${p}`), p).not.toBeNull();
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
