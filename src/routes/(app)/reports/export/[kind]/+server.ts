import { error } from '@sveltejs/kit';
import { getDb } from '../../../../../lib/server/db';
import { getSettings } from '../../../../../lib/core/settings';
import { todayYmd } from '../../../../../lib/dates';
import { parsePeriod } from '../../../../../lib/report-period';
import { CSV_KINDS, csvFor, type CsvKind } from '../../../../../lib/core/reports/csv';
import type { RequestHandler } from './$types';
import { runExclusive } from '../../../../../lib/core/db/lock';

export const GET: RequestHandler = ({ url, params }) =>
	runExclusive(async () => {
		if (!(CSV_KINDS as readonly string[]).includes(params.kind)) error(404, 'Not found');
		const db = getDb();
		const today = todayYmd((await getSettings(db))?.timezone ?? 'UTC');
		const { filename, body } = await csvFor(
			db,
			params.kind as CsvKind,
			parsePeriod(url.searchParams, today)
		);
		return new Response(body, {
			headers: {
				'Content-Type': 'text/csv; charset=utf-8',
				'Content-Disposition': `attachment; filename="${filename}"`,
				'Cache-Control': 'no-store'
			}
		});
	});
