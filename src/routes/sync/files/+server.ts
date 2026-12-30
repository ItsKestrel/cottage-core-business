import { runExclusive } from '../../../lib/core/db/lock';
import { getDb } from '../../../lib/server/db';
import { listFiles } from '../../../lib/server/sync/files';
import { answerJson, deviceRequest, headersOf, syncEndpoint } from '../../../lib/server/sync/http';
import type { RequestHandler } from './$types';

/** Every photo and receipt there is, to compare with the device's own. */
export const GET: RequestHandler = syncEndpoint(async (event) => {
	await runExclusive(() => deviceRequest(getDb(), event, headersOf(event)));
	return answerJson(await listFiles());
});
