import { redirect } from '@sveltejs/kit';
import { listBackups, readManifest } from '../../../lib/server/backup/list';
import {
	confirmAction,
	KIND_LABEL,
	nameDateText,
	restoreAction
} from '../../../lib/server/backup/restore-form';
import { copyDir } from '../../../lib/server/backup/state';
import { getDb } from '../../../lib/server/db';
import { hasOwner } from '../../../lib/core/settings';
import type { Actions, PageServerLoad } from './$types';
import { runExclusive } from '../../../lib/core/db/lock';

// Reachable without a session, so every step checks again at the moment of use that
// no owner exists (the hook checked once, but an owner may have been made since).
async function requireFreshInstall(user: App.Locals['user']): Promise<void> {
	if (await hasOwner(getDb())) redirect(303, user ? '/' : '/login');
}

// Backups from any install: this server is new, so none are its own yet. There is no business
// time zone yet, so a listed backup is dated by its name, as in the list, and an upload by its
// manifest with the zone named.
const ANY = { allInstalls: true, date: { tz: 'UTC', nameZone: true, fromName: true } };

export const load: PageServerLoad = ({ locals }) =>
	runExclusive(async () => {
		await requireFreshInstall(locals.user);
		return {
			rows: listBackups(ANY).map((b) => ({
				name: b.name,
				dateText: nameDateText(b.ymd, b.hm),
				kindLabel: KIND_LABEL[b.kind],
				businessName: readManifest(b.path)?.businessName ?? '',
				onNas: b.where === 'nas'
			})),
			copyConfigured: copyDir() !== null
		};
	});

export const actions: Actions = {
	confirm: async ({ request, locals }) => {
		const data = await request.formData();
		return runExclusive(async () => {
			await requireFreshInstall(locals.user);
			return confirmAction(data, ANY);
		});
	},

	restore: async ({ request, cookies, locals }) => {
		const data = await request.formData();
		return runExclusive(async () => {
			await requireFreshInstall(locals.user);
			// Called straight after the owner check, with nothing awaited before the swap: a
			// fresh-install restore checks and swaps synchronously, so setup can't make an owner
			// in between.
			return restoreAction(data, cookies, { ...ANY, freshInstall: true });
		});
	}
};
