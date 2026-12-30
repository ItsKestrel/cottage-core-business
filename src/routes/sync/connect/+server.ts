import { runExclusive } from '../../../lib/core/db/lock';
import { hasOwner } from '../../../lib/core/settings';
import { normalizeUsername } from '../../../lib/server/auth/password';
import { loginGuard } from '../../../lib/server/auth/rate-limit';
import { getDb } from '../../../lib/server/db';
import { connectDevice, mayConnect, syncIds } from '../../../lib/server/sync/devices';
import {
	answerJson,
	badRequest,
	bodyOf,
	checkVersion,
	syncEndpoint,
	SyncRefusal
} from '../../../lib/server/sync/http';
import { authenticate } from '../../../lib/server/users';
import { summaryOf } from '../../../lib/sync/summary';
import type { ConnectAnswer } from '../../../lib/sync/types';
import type { RequestHandler } from './$types';

const DEVICE_ID = /^[\w-]{8,64}$/;

/** Signs a device in once with a name and password, for a token that lasts until it's ended. */
export const POST: RequestHandler = syncEndpoint(async (event) => {
	const { username, password, deviceId, label, version } = await bodyOf(event);
	if (typeof username !== 'string' || typeof password !== 'string') throw badRequest();
	if (typeof deviceId !== 'string' || !DEVICE_ID.test(deviceId)) throw badRequest();
	const ip = event.getClientAddress();
	return await runExclusive(async () => {
		const db = getDb();
		const now = Date.now();
		if (!(await hasOwner(db)))
			throw new SyncRefusal(
				401,
				'sign-in',
				"The server isn't set up yet. Open it in a browser first"
			);
		const name = normalizeUsername(username);
		if (loginGuard.isBlocked(name, ip, now))
			throw new SyncRefusal(429, 'wait', 'Too many attempts. Try again in 15 minutes.');
		// Counted before the slow check, as on the login page.
		loginGuard.recordFailure(name, ip, now);
		const user = await authenticate(db, username, password);
		if (!user) throw new SyncRefusal(401, 'sign-in', 'Wrong username or password');
		loginGuard.reset(name, ip);
		if (!mayConnect(user))
			throw new SyncRefusal(403, 'access', 'Only an account with access to everything can connect');
		checkVersion(version);
		const token = await connectDevice(db, {
			id: deviceId,
			userId: user.id,
			label: (typeof label === 'string' && label.trim().slice(0, 60)) || 'Device',
			now
		});
		if (!token)
			throw new SyncRefusal(
				403,
				'access',
				'This device is connected with another account. Disconnect it first'
			);
		return answerJson({
			token,
			...(await syncIds(db)),
			user: { id: user.id, displayName: user.displayName },
			summary: await summaryOf(db)
		} satisfies ConnectAnswer);
	});
});
