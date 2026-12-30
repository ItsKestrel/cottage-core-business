import { runExclusive } from '../../../lib/core/db/lock';
import { getDb } from '../../../lib/server/db';
import { copyForDevice } from '../../../lib/server/sync/copy';
import { deviceRequest, headersOf, syncEndpoint } from '../../../lib/server/sync/http';
import type { RequestHandler } from './$types';

/** All the records, as an SQLite file. */
export const GET: RequestHandler = syncEndpoint(async (event) => {
	const { bytes, number } = await runExclusive(async () => {
		const db = getDb();
		await deviceRequest(db, event, headersOf(event));
		return await copyForDevice(db);
	});
	return new Response(new Uint8Array(bytes), {
		headers: {
			'Content-Type': 'application/vnd.sqlite3',
			'Cache-Control': 'no-store',
			'X-Sync-Number': String(number)
		}
	});
});
