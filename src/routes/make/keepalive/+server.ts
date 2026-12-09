import { touchBakingSession } from '../../../lib/server/auth/session';
import { getDb } from '../../../lib/server/db';
import type { RequestHandler } from './$types';
import { runExclusive } from '../../../lib/core/db/lock';

// Make pages' ping. The hook has already validated the session in the baking area and
// redirected locked or signed-out callers (helpers get 403). It records baking activity only,
// so a long bake never keeps the rest of the app unlocked.
export const POST: RequestHandler = ({ locals }) =>
	runExclusive(async () => {
		if (locals.session) touchBakingSession(getDb(), locals.session.id, Date.now());
		return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
	});
