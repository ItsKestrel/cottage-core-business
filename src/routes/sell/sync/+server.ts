import { redirect } from '@sveltejs/kit';
import { can } from '../../../lib/areas';
import { getDb } from '../../../lib/server/db';
import { applyOps } from '../../../lib/core/selling/sync';
import { MAX_OPS } from '../../../lib/sync-ops';
import type { RequestHandler } from './$types';
import { runExclusive } from '../../../lib/core/db/lock';

const noStore = { 'Cache-Control': 'no-store' };

/**
 * The device's queued sales, giveaways and undos. The hook lets a locked session through so the
 * queue drains before the PIN is typed, and checks it passively so syncing is not activity.
 */
export const POST: RequestHandler = async ({ request, locals }) => {
	const user = locals.user;
	if (!user) redirect(303, '/login');
	if (!can(user.areas, 'selling'))
		return new Response('No access to Selling', { status: 403, headers: noStore });
	if (!(request.headers.get('content-type') ?? '').includes('application/json'))
		return new Response('Send JSON', { status: 415, headers: noStore });
	// Read before the database lock, so a slow connection never holds it.
	let body: unknown;
	try {
		body = await request.json();
	} catch {
		body = null;
	}
	const ops = body && typeof body === 'object' ? (body as { ops?: unknown }).ops : undefined;
	if (!Array.isArray(ops) || ops.length > MAX_OPS)
		return new Response('Bad ops', { status: 400, headers: noStore });
	const results = await runExclusive(() =>
		applyOps(getDb(), ops, { userId: user.id, now: Date.now() })
	);
	return new Response(JSON.stringify({ results }), {
		status: 200,
		headers: { ...noStore, 'Content-Type': 'application/json' }
	});
};
