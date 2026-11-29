import { json } from '@sveltejs/kit';
import { getDb } from '../../../../lib/server/db';
import { receiveChunk } from '../../../../lib/server/backup/upload';
import { hasOwner } from '../../../../lib/server/settings';
import type { RequestHandler } from './$types';

/** One chunk of a backup zip, with no session: only while no owner exists. */
export const POST: RequestHandler = ({ request, url }) => {
	// checked here too, not only in the hook: an owner may have been made since
	if (hasOwner(getDb())) return json({ message: 'Setup is already finished' }, { status: 403 });
	return receiveChunk(request, url);
};
