import { APP_VERSION, SOURCE_URL } from '../../../lib/app-info';
import { BackupStateError } from '../../../lib/server/backup/state';
import { backupStatus } from '../../../lib/server/backup/status';
import { listSessions } from '../../../lib/server/auth/session';
import { getDb, type AppDb } from '../../../lib/server/db';
import { listExpenseCategories } from '../../../lib/core/expenses/categories';
import { listPaymentTypes, listSavedDiscounts } from '../../../lib/core/selling/setup';
import { listRecipeCategories } from '../../../lib/core/recipes/categories';
import { getSettings } from '../../../lib/core/settings';
import { listUsers } from '../../../lib/core/users';
import { bpsToPercent } from '../../../lib/tax-rate';
import type { PageServerLoad } from './$types';
import { runExclusive } from '../../../lib/core/db/lock';

export type HomeRow = {
	label: string;
	value: string;
	href: string;
	state?: 'ok' | 'failed';
};

const TAX_WORD = { added: 'Added', included: 'Included' } as const;

function paymentsText(labels: string[]): string {
	if (labels.length === 0) return 'None';
	const head = labels.slice(0, 3).join(', ');
	return labels.length > 3 ? `${head} +${labels.length - 3}` : head;
}

function categoriesText(n: number): string {
	return n === 0 ? 'None' : n === 1 ? '1 category' : `${n} categories`;
}

function usersText(users: unknown[]): string {
	return users.length <= 1 ? 'Just you' : `${users.length} users`;
}

/** The backup status, or null when the state file can't be read (the Backup page shows why). */
function readableBackupStatus(db: AppDb, tz: string) {
	try {
		return backupStatus(db, tz);
	} catch (e) {
		if (e instanceof BackupStateError) return null;
		throw e;
	}
}

export const load: PageServerLoad = () =>
	runExclusive(async () => {
		const db = getDb();
		const s = await getSettings(db);
		const tz = s?.timezone ?? 'UTC';
		const tax =
			s?.taxMode === 'added' || s?.taxMode === 'included'
				? `${TAX_WORD[s.taxMode]} · ${bpsToPercent(s.taxRateBps ?? 0)}%`
				: 'Off';
		const discounts = (await listSavedDiscounts(db)).length;
		const users = (await listUsers(db)).filter((u) => !u.disabled);
		const backup = readableBackupStatus(db, tz);
		const backupRow: HomeRow =
			backup === null
				? {
						label: 'Last backup',
						value: "Can't read backup status",
						href: '/settings/backup',
						state: 'failed'
					}
				: backup.state === 'ok'
					? {
							label: 'Last backup',
							value: `✓ ${backup.text}`,
							href: '/settings/backup',
							state: 'ok'
						}
					: backup.state === 'failed'
						? {
								label: 'Last backup',
								value: `✕ Failed ${backup.text}`,
								href: '/settings/backup',
								state: 'failed'
							}
						: { label: 'Last backup', value: 'Never', href: '/settings/backup' };
		const groups: { title: string; rows: HomeRow[] }[] = [
			{
				title: 'Business',
				rows: [
					{
						label: 'Name, currency, time zone',
						value: `${s?.businessName ?? ''} · ${s?.currency ?? ''} · ${s?.timezone ?? ''}`,
						href: '/settings/business'
					}
				]
			},
			{
				title: 'Money',
				rows: [
					{ label: 'Sales tax', value: tax, href: '/settings/money' },
					{
						label: 'Cost and margin',
						value: `Last ${s?.costWindow ?? 3} purchases · warn under ${s?.marginWarningPercent ?? 30}%`,
						href: '/settings/money'
					}
				]
			},
			{
				title: 'Kitchen',
				rows: [
					{
						label: 'Recipe categories',
						value: categoriesText((await listRecipeCategories(db)).length),
						href: '/settings/recipe-categories'
					}
				]
			},
			{
				title: 'Selling',
				rows: [
					{
						label: 'Payment types',
						value: paymentsText((await listPaymentTypes(db)).map((p) => p.label)),
						href: '/settings/payment-types'
					},
					{
						label: 'Saved discounts',
						value: discounts === 0 ? 'None' : String(discounts),
						href: '/settings/discounts'
					}
				]
			},
			{
				title: 'Expenses',
				rows: [
					{
						label: 'Expense categories',
						value: String((await listExpenseCategories(db)).length),
						href: '/settings/categories'
					},
					{
						label: 'Barcode name lookup',
						value: s?.barcodeLookup ? 'On' : 'Off',
						href: '/settings/expenses'
					}
				]
			},
			{
				title: 'People and security',
				rows: [
					{ label: 'Users', value: usersText(users), href: '/settings/users' },
					{
						label: 'Auto-lock',
						value: `${s?.autoLockMinutes ?? 5} min · baking view ${
							s?.bakingLockMinutes ? `${s.bakingLockMinutes} min` : 'never'
						}`,
						href: '/settings/security'
					},
					{
						label: 'Devices',
						value: `${listSessions(db).length} signed in`,
						href: '/settings/devices'
					},
					{ label: 'Change my PIN', value: '', href: '/account/pin' },
					{ label: 'Change my password', value: '', href: '/account/password' }
				]
			},
			{ title: 'Backup', rows: [backupRow] },
			{
				title: 'About',
				rows: [{ label: 'Source code', value: `Version ${APP_VERSION}`, href: SOURCE_URL }]
			}
		];
		return { groups };
	});

export const actions = {};
