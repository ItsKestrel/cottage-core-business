import { redirect } from '@sveltejs/kit';
import type { Handle } from '@sveltejs/kit/hooks';
import { decideAccess } from './lib/server/auth/access';
import { SESSION_COOKIE, validateSessionToken } from './lib/server/auth/session';
import { getDb } from './lib/server/db';
import { getSettings, hasOwner } from './lib/server/settings';

export const handle: Handle = async ({ event, resolve }) => {
	const db = getDb();
	const now = Date.now();
	const token = event.cookies.get(SESSION_COOKIE);
	const found = token
		? validateSessionToken(db, token, {
				now,
				autoLockMinutes: getSettings(db)?.autoLockMinutes ?? 5
			})
		: null;
	event.locals.user = found?.user ?? null;
	event.locals.session = found?.session ?? null;

	const access = decideAccess({
		path: event.url.pathname,
		method: event.request.method,
		hasOwner: hasOwner(db),
		user: found ? { role: found.user.role, hasPin: found.user.hasPin } : null,
		locked: found?.session.locked ?? false
	});
	if (access.kind === 'redirect') redirect(303, access.to);
	if (access.kind === 'forbidden')
		return new Response('Not allowed for this account', { status: 403 });

	const response = await resolve(event);
	if (found) response.headers.set('Cache-Control', 'no-store');
	return response;
};
