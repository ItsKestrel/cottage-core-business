import { runExclusive } from '../../../lib/core/db/lock';
import { isRestoring } from '../../../lib/server/backup/flags';
import { getDb } from '../../../lib/server/db';
import { serverFiles } from '../../../lib/server/files';
import {
	answerJson,
	badRequest,
	bodyOf,
	checkVersion,
	deviceRequest,
	syncEndpoint,
	SyncRefusal
} from '../../../lib/server/sync/http';
import { readUpload, removeUploads } from '../../../lib/server/sync/uploads';
import { saveMatches } from '../../../lib/sync/matches';
import { parseSending } from '../../../lib/sync/parse';
import { perform, UploadMissing } from '../../../lib/sync/perform';
import type { Answer, SendAnswer } from '../../../lib/sync/types';
import { upgradeAction } from '../../../lib/sync/upgrade';
import type { RequestHandler } from './$types';

/**
 * What was done on a device since it last sent, in order. Each action has the lock to itself, so
 * people in the browser never wait for a whole batch, and the device is checked again each time.
 */
export const POST: RequestHandler = syncEndpoint(async (event) => {
	const body = await bodyOf(event);
	const arrived = Date.now();
	const { device } = await runExclusive(() => deviceRequest(getDb(), event, body));
	const sending = parseSending(body);
	if (!sending) throw badRequest();
	const { held, matches } = sending;
	const actions = sending.actions.map(upgradeAction);
	// An action from a newer version than its app says it is: let the version check explain.
	if (actions.some((a) => !a)) checkVersion({ migration: Number.MAX_SAFE_INTEGER, actions: 0 });
	if (!(await runExclusive(() => saveMatches(getDb(), device.id, matches))))
		throw badRequest("The record chosen isn't there any more");

	const answers: Answer[] = [];
	const stopped = (missing?: SendAnswer['missing']) =>
		answerJson({ answers, stopped: true, ...(missing ? { missing } : {}) } satisfies SendAnswer);
	for (const action of actions) {
		if (!action) return stopped();
		// The database never makes this wait, so let requests that have come in meanwhile start.
		await new Promise((r) => setImmediate(r));
		try {
			const answer = await runExclusive(async () => {
				// Reading the database now would reopen it while its files are being swapped.
				if (isRestoring()) return null;
				const db = getDb();
				const { user } = await deviceRequest(db, event, body);
				return await perform(
					{
						db,
						files: serverFiles(),
						deviceId: device.id,
						user,
						now: Date.now(),
						clockOffset: arrived - sending.clock,
						held,
						upload: async (id, field) => readUpload(device.id, id, field)
					},
					action
				);
			});
			if (!answer) return stopped();
			answers.push(answer);
			if (answer.outcome !== 'held') removeUploads(device.id, action.id);
		} catch (e) {
			// What was done stays done and must be answered; the next request says what's wrong.
			if (e instanceof UploadMissing) return stopped({ action: action.id, field: e.message });
			if (!(e instanceof SyncRefusal)) console.error('Sync stopped at', action.id, e);
			return stopped();
		}
	}
	return answerJson({ answers, stopped: false } satisfies SendAnswer);
});
