import { describe, expect, it } from 'vitest';
import { REPORTS, currentReport, reportHref } from '../../src/lib/report-links';

describe('currentReport', () => {
	it('maps each report to itself', () => {
		for (const r of REPORTS) expect(currentReport(r.path)).toBe(r.path);
	});
	it('picks the longest matching path', () => {
		expect(currentReport('/reports/sales')).toBe('/reports/sales');
		expect(currentReport('/reports/sales/booth/abc')).toBe('/reports/sales/booth');
	});
	it('maps expenses to Overview and export kinds to Export CSV', () => {
		expect(currentReport('/reports/expenses')).toBe('/reports');
		expect(currentReport('/reports/export/sales')).toBe('/reports/export');
	});
});

describe('reportHref', () => {
	it('keeps only the period', () => {
		const s = new URLSearchParams('p=range&from=2026-01-01&to=2026-01-31&cat=z&sort=units');
		expect(reportHref('/reports/tax', s)).toBe(
			'/reports/tax?p=range&from=2026-01-01&to=2026-01-31'
		);
	});
	it('keeps p and d', () => {
		expect(reportHref('/reports', new URLSearchParams('p=month&d=2026-05-01&cat=x'))).toBe(
			'/reports?p=month&d=2026-05-01'
		);
	});
	it('has no query when there is no period', () => {
		expect(reportHref('/reports/tax', new URLSearchParams('cat=x'))).toBe('/reports/tax');
	});
});
