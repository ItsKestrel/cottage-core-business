import type { RequestHandler } from './$types';

// The hook (which runs before this) validates the session and records activity.
export const POST: RequestHandler = () =>
	new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
