import { runExclusive } from '../../../../../lib/core/db/lock';
import { getDb } from '../../../../../lib/server/db';
import { isFileArea, isFileName, readShared } from '../../../../../lib/server/sync/files';
import {
	badRequest,
	deviceRequest,
	headersOf,
	syncEndpoint
} from '../../../../../lib/server/sync/http';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = syncEndpoint(async (event) => {
	await runExclusive(() => deviceRequest(getDb(), event, headersOf(event)));
	const { area, name } = event.params;
	if (!area || !name || !isFileArea(area) || !isFileName(name)) throw badRequest();
	const bytes = await readShared(area, name);
	if (!bytes) return new Response('Not found', { status: 404 });
	return new Response(new Uint8Array(bytes), {
		headers: {
			'Content-Type': 'application/octet-stream',
			'X-Content-Type-Options': 'nosniff',
			'Cache-Control': 'no-store'
		}
	});
});
