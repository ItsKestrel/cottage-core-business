import { runExclusive } from '../../../../lib/core/db/lock';
import { receiveChunk } from '../../../../lib/server/backup/upload';
import { getDb } from '../../../../lib/server/db';
import {
	badRequest,
	deviceRequest,
	headersOf,
	syncEndpoint
} from '../../../../lib/server/sync/http';
import type { RequestHandler } from './$types';

/** One piece of a backup file, as a raw body: ?id=&index=&total=. */
export const POST: RequestHandler = syncEndpoint(async (event) => {
	await runExclusive(() => deviceRequest(getDb(), event, headersOf(event)));
	const answer = await receiveChunk(event.request, event.url);
	if (!answer.ok) throw badRequest(((await answer.json()) as { message: string }).message);
	return answer;
});
