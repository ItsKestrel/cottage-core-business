import { fail, redirect } from '@sveltejs/kit';
import { rmSync } from 'node:fs';
import { clearSessionCookie } from '../../../lib/server/auth/cookies';
import { listBackups, readManifest } from '../../../lib/server/backup/list';
import { restoreBackup, RestoreError } from '../../../lib/server/backup/restore';
import {
	GONE,
	KIND_LABEL,
	nameDateText,
	resolveSource,
	restoreDetails,
	UNREADABLE,
	type Source
} from '../../../lib/server/backup/restore-form';
import { copyDir } from '../../../lib/server/backup/state';
import { getDb } from '../../../lib/server/db';
import { hasOwner } from '../../../lib/server/settings';
import type { Actions, PageServerLoad } from './$types';

// Reachable without a session, so every step checks again at the moment of use that
// no owner exists (the hook checked once, but an owner may have been made since).
function requireFreshInstall(user: App.Locals['user']): void {
	if (hasOwner(getDb())) redirect(303, user ? '/' : '/login');
}

// Backups from any install: this server is new, so none are its own yet.
const ANY = { allInstalls: true };

// No business time zone yet, so the manifest's time names its zone.
const confirmation = (source: Source, path: string) =>
	restoreDetails(source, path, { tz: 'UTC', nameZone: true });

export const load: PageServerLoad = ({ locals }) => {
	requireFreshInstall(locals.user);
	return {
		rows: listBackups(ANY).map((b) => ({
			name: b.name,
			dateText: nameDateText(b.ymd, b.hm),
			kindLabel: KIND_LABEL[b.kind],
			businessName: readManifest(b.path)?.businessName ?? '',
			onNas: b.where !== 'local'
		})),
		copyConfigured: copyDir() !== null
	};
};

export const actions: Actions = {
	confirm: async ({ request, locals }) => {
		const data = await request.formData();
		requireFreshInstall(locals.user);
		const found = resolveSource(data, ANY);
		if (!found) return fail(404, { action: 'confirm', message: GONE });
		const confirm = confirmation(found.source, found.path);
		if (!confirm) return fail(400, { action: 'confirm', message: UNREADABLE });
		return { action: 'confirm', confirm };
	},

	restore: async ({ request, cookies, locals }) => {
		const data = await request.formData();
		requireFreshInstall(locals.user);
		const found = resolveSource(data, ANY);
		if (!found) return fail(404, { action: 'restore', message: GONE });
		const confirm = confirmation(found.source, found.path);
		if (data.get('confirmText') !== 'RESTORE')
			return fail(400, { action: 'restore', message: 'Type RESTORE to confirm.', confirm });

		let createdAt: string;
		try {
			// No await between the owner check above and this call: a fresh-install restore
			// checks and swaps synchronously, so setup can't make an owner in between.
			createdAt = (await restoreBackup(found.path, { freshInstall: true })).createdAt;
		} catch (e) {
			if (e instanceof RestoreError)
				return fail(400, { action: 'restore', message: e.message, confirm });
			throw e;
		}
		if (found.source.uploadId) rmSync(found.path, { force: true });
		clearSessionCookie(cookies);
		redirect(303, `/login?restored=${encodeURIComponent(createdAt)}`);
	}
};
