import { eq } from 'drizzle-orm';
import { runExclusive } from '../../../lib/core/db/lock';
import { syncDevices } from '../../../lib/core/db/schema';
import { getDb } from '../../../lib/server/db';
import { filesOf } from '../../../lib/server/sync/files';
import {
	answerJson,
	badRequest,
	bodyOf,
	deviceRequest,
	isObj,
	syncEndpoint
} from '../../../lib/server/sync/http';
import { changedRows, isRowRef } from '../../../lib/sync/receive';
import type { ReceiveAnswer, RowRef } from '../../../lib/sync/types';
import type { RequestHandler } from './$types';

const isRef = (r: unknown): r is RowRef =>
	isObj(r) && typeof r.table === 'string' && typeof r.key === 'string' && isRowRef(r as RowRef);

/** What changed after change number `since`, and the rows in `also`, as they are now. */
export const POST: RequestHandler = syncEndpoint(async (event) => {
	const body = await bodyOf(event);
	const received = await runExclusive(async () => {
		const db = getDb();
		const { device } = await deviceRequest(db, event, body);
		const { since, also } = body;
		if (!Number.isSafeInteger(since) || (since as number) < 0) throw badRequest();
		if (!Array.isArray(also) || also.length > 50_000 || !also.every(isRef)) throw badRequest();
		// It has everything up to here, so those changes needn't be kept for it.
		await db
			.update(syncDevices)
			.set({ receivedN: since as number })
			.where(eq(syncDevices.id, device.id))
			.run();
		return await changedRows(db, since as number, also);
	});
	if (!received) return answerJson({ full: true } satisfies ReceiveAnswer);
	return answerJson({ ...received, files: await filesOf(received.rows) } satisfies ReceiveAnswer);
});
