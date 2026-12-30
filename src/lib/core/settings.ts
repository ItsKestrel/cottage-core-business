import { eq } from 'drizzle-orm';
import type { CoreDb } from './db/types';
import { settings, users } from './db/schema';
import { ValidationError } from './errors';
import { clock } from './action-scope';

export type Settings = {
	businessName: string;
	currency: string;
	timezone: string;
	autoLockMinutes: number;
	costWindow: number;
	barcodeLookup: boolean;
	marginWarningPercent: number;
	bakingLockMinutes: number;
	taxMode: 'off' | 'added' | 'included';
	taxRateBps: number;
};

export async function getSettings(db: CoreDb): Promise<Settings | null> {
	const row = await db.select().from(settings).where(eq(settings.id, 1)).get();
	if (!row) return null;
	const {
		businessName,
		currency,
		timezone,
		autoLockMinutes,
		costWindow,
		barcodeLookup,
		marginWarningPercent,
		bakingLockMinutes,
		taxMode,
		taxRateBps
	} = row;
	return {
		businessName,
		currency,
		timezone,
		autoLockMinutes,
		costWindow,
		barcodeLookup,
		marginWarningPercent,
		bakingLockMinutes,
		taxMode,
		taxRateBps
	};
}

/** Any user exists: setup is done. (The first user, made at setup, has every area.) */
export async function hasOwner(db: CoreDb): Promise<boolean> {
	return !!(await db.select({ id: users.id }).from(users).get());
}

function validate(merged: Partial<Settings>, patch: Partial<Settings>): Settings {
	const errors: Record<string, string> = {};
	const present = (k: keyof Settings) => patch[k] !== undefined || merged[k] === undefined;

	if (present('businessName')) {
		const name = typeof merged.businessName === 'string' ? merged.businessName.trim() : '';
		if (name.length < 1 || name.length > 80)
			errors.businessName = 'Business name must be 1 to 80 characters';
		else merged.businessName = name;
	}
	if (present('currency')) {
		let ok = typeof merged.currency === 'string' && /^[A-Z]{3}$/.test(merged.currency);
		if (ok) {
			try {
				new Intl.NumberFormat('en', { style: 'currency', currency: merged.currency });
			} catch {
				ok = false;
			}
		}
		if (!ok) errors.currency = 'Currency must be a valid 3-letter ISO 4217 code';
	}
	if (present('timezone')) {
		let ok = typeof merged.timezone === 'string' && merged.timezone.length > 0;
		if (ok) {
			try {
				new Intl.DateTimeFormat('en', { timeZone: merged.timezone });
			} catch {
				ok = false;
			}
		}
		if (!ok) errors.timezone = 'Timezone must be a valid IANA timezone';
	}
	if (present('autoLockMinutes')) {
		const m = merged.autoLockMinutes;
		if (typeof m !== 'number' || !Number.isInteger(m) || m < 1 || m > 60)
			errors.autoLockMinutes = 'Auto-lock must be a whole number of minutes from 1 to 60';
	}
	if (present('costWindow')) {
		const n = merged.costWindow;
		if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > 10)
			errors.costWindow = 'Cost window must be a whole number from 1 to 10';
	}
	if (present('barcodeLookup') && typeof merged.barcodeLookup !== 'boolean')
		errors.barcodeLookup = 'Barcode lookup must be on or off';
	if (present('marginWarningPercent')) {
		const n = merged.marginWarningPercent;
		if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > 100)
			errors.marginWarningPercent = 'Margin warning must be a whole number from 0 to 100';
	}
	if (present('bakingLockMinutes')) {
		const n = merged.bakingLockMinutes;
		if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > 240)
			errors.bakingLockMinutes =
				'Baking view auto-lock must be a whole number of minutes from 0 to 240';
	}
	if (present('taxMode') && !['off', 'added', 'included'].includes(merged.taxMode as string))
		errors.taxMode = 'Tax mode must be off, added or included';
	if (present('taxRateBps')) {
		const n = merged.taxRateBps;
		if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > 2500)
			errors.taxRateBps = 'Tax rate must be 0 to 25%';
	}
	if (Object.keys(errors).length) throw new ValidationError(errors);
	return merged as Settings;
}

/** Throws ValidationError if the patch (applied over defaults) is invalid. */
export function checkSettings(patch: Partial<Settings>): void {
	validate(
		{
			autoLockMinutes: 5,
			costWindow: 3,
			barcodeLookup: false,
			marginWarningPercent: 30,
			bakingLockMinutes: 60,
			taxMode: 'off',
			taxRateBps: 0,
			...patch
		},
		patch
	);
}

export async function updateSettings(db: CoreDb, patch: Partial<Settings>): Promise<Settings> {
	const clean: Partial<Settings> = {};
	for (const k of [
		'businessName',
		'currency',
		'timezone',
		'autoLockMinutes',
		'costWindow',
		'barcodeLookup',
		'marginWarningPercent',
		'bakingLockMinutes',
		'taxMode',
		'taxRateBps'
	] as const) {
		if (patch[k] !== undefined) (clean as Record<string, unknown>)[k] = patch[k];
	}
	const current = await getSettings(db);
	const merged = validate(
		{
			autoLockMinutes: 5,
			costWindow: 3,
			barcodeLookup: false,
			marginWarningPercent: 30,
			bakingLockMinutes: 60,
			taxMode: 'off',
			taxRateBps: 0,
			...current,
			...clean
		},
		clean
	);
	const row = { id: 1, ...merged, updatedAt: clock() };
	await db.insert(settings).values(row).onConflictDoUpdate({ target: settings.id, set: row }).run();
	return merged;
}
