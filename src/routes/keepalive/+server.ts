import { touchSession } from '../../lib/server/auth/session';
import { getDb } from '../../lib/server/db';
import type { RequestHandler } from './$types';

// The hook has already validated the session and redirected locked or signed-out callers.
// Real client activity always counts, regardless of the hook's write throttle.
export const POST: RequestHandler = ({ locals }) => {
	if (locals.session) touchSession(getDb(), locals.session.id, Date.now());
	return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
};
