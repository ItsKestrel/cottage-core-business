import { runExclusive } from '../../../lib/core/db/lock';
import { getDb } from '../../../lib/server/db';
import { disconnectDevice } from '../../../lib/server/sync/devices';
import { answerJson, deviceIn, syncEndpoint } from '../../../lib/server/sync/http';
import type { RequestHandler } from './$types';

/** Ends the token. Works from any version, so an old device can always leave. */
export const POST: RequestHandler = syncEndpoint((event) =>
	runExclusive(async () => {
		const db = getDb();
		await disconnectDevice(db, (await deviceIn(db, event)).device.id);
		return answerJson({});
	})
);
