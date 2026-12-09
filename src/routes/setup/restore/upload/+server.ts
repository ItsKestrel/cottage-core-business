import { json } from '@sveltejs/kit';
import { getDb } from '../../../../lib/server/db';
import { receiveChunk } from '../../../../lib/server/backup/upload';
import { hasOwner } from '../../../../lib/core/settings';
import type { RequestHandler } from './$types';
import { runExclusive } from '../../../../lib/core/db/lock';

/** One chunk of a backup zip, with no session: only while no owner exists. */
export const POST: RequestHandler = async ({ request, url }) => {
	// checked here too, not only in the hook: an owner may have been made since
	if (await runExclusive(() => hasOwner(getDb())))
		return json({ message: 'Setup is already finished' }, { status: 403 });
	return receiveChunk(request, url);
};
