import { existsSync, rmSync } from 'node:fs';
import { runExclusive } from '../../../lib/core/db/lock';
import { RestoreError } from '../../../lib/server/backup/restore';
import { isUploadId, uploadPath } from '../../../lib/server/backup/upload';
import { getDb } from '../../../lib/server/db';
import { syncIds } from '../../../lib/server/sync/devices';
import {
	answerJson,
	badRequest,
	bodyOf,
	deviceRequest,
	syncEndpoint
} from '../../../lib/server/sync/http';
import { replaceRecords } from '../../../lib/server/sync/replace';
import type { RequestHandler } from './$types';

/** The device's records, sent before as a backup file, take the place of the server's. */
export const POST: RequestHandler = syncEndpoint(async (event) => {
	const body = await bodyOf(event);
	return await runExclusive(async () => {
		const { user } = await deviceRequest(getDb(), event, body);
		const { upload, person, confirm } = body;
		if (confirm !== 'REPLACE') throw badRequest('Not confirmed, so nothing was changed');
		if (typeof upload !== 'string' || !isUploadId(upload) || typeof person !== 'string')
			throw badRequest();
		const path = uploadPath(upload);
		if (!existsSync(path)) throw badRequest("The records haven't arrived. Try again");
		try {
			await replaceRecords(path, { person, userId: user.id });
		} catch (e) {
			if (e instanceof RestoreError) throw badRequest(e.message);
			throw e;
		} finally {
			rmSync(path, { force: true });
		}
		return answerJson({ identity: (await syncIds(getDb())).identity });
	});
});
