import { ValidationError } from '../../src/lib/core/errors';
import { getSettings, hasOwner, updateSettings } from '../../src/lib/core/settings';
import { openTestDb } from './helpers/db';

const db = () => openTestDb();
it('starts with no settings and no owner', async () => {
	const d = await db();
	expect(await getSettings(d)).toBeNull();
	expect(await hasOwner(d)).toBe(false);
});
it('updateSettings creates row with autoLock default 5', async () => {
	const d = await db();
	const s = await updateSettings(d, {
		businessName: 'Sam Bakes',
		currency: 'USD',
		timezone: 'America/Chicago'
	});
	expect(s).toEqual({
		businessName: 'Sam Bakes',
		currency: 'USD',
		timezone: 'America/Chicago',
		autoLockMinutes: 5,
		costWindow: 3,
		barcodeLookup: false,
		marginWarningPercent: 30,
		bakingLockMinutes: 60,
		taxMode: 'off',
		taxRateBps: 0
	});
});
it.each([
	[{ currency: 'usd' }, 'currency'],
	[{ timezone: 'Mars/Base' }, 'timezone'],
	[{ autoLockMinutes: 0 }, 'autoLockMinutes'],
	[{ autoLockMinutes: 61 }, 'autoLockMinutes'],
	[{ businessName: '   ' }, 'businessName']
])('rejects %o', async (patch, field) => {
	const d = await db();
	await updateSettings(d, { businessName: 'X', currency: 'USD', timezone: 'UTC' });
	try {
		await updateSettings(d, patch as any);
		expect.unreachable();
	} catch (e) {
		expect(e).toBeInstanceOf(ValidationError);
		expect((e as ValidationError).fields).toHaveProperty(field);
	}
});

it('updateSettings ignores unknown keys', async () => {
	const d = await db();
	const s = await updateSettings(d, {
		businessName: 'X',
		currency: 'USD',
		timezone: 'UTC',
		id: 7
	} as any);
	expect(s).toEqual({
		businessName: 'X',
		currency: 'USD',
		timezone: 'UTC',
		autoLockMinutes: 5,
		costWindow: 3,
		barcodeLookup: false,
		marginWarningPercent: 30,
		bakingLockMinutes: 60,
		taxMode: 'off',
		taxRateBps: 0
	});
	expect(await getSettings(d)).toEqual(s);
});

it('barcodeLookup defaults to false and round-trips', async () => {
	const d = await db();
	await updateSettings(d, { businessName: 'X', currency: 'USD', timezone: 'UTC' });
	expect((await getSettings(d))!.barcodeLookup).toBe(false);
	await updateSettings(d, { barcodeLookup: true });
	expect((await getSettings(d))!.barcodeLookup).toBe(true);
	await updateSettings(d, { barcodeLookup: false });
	expect((await getSettings(d))!.barcodeLookup).toBe(false);
});

it('baking lock and margin warning default to 60 and 30', async () => {
	const d = await db();
	await updateSettings(d, { businessName: 'X', currency: 'USD', timezone: 'UTC' });
	expect(await getSettings(d)).toMatchObject({ marginWarningPercent: 30, bakingLockMinutes: 60 });
});

it.each([0, 240])('accepts bakingLockMinutes %i', async (n) => {
	const d = await db();
	await updateSettings(d, { businessName: 'X', currency: 'USD', timezone: 'UTC' });
	expect((await updateSettings(d, { bakingLockMinutes: n })).bakingLockMinutes).toBe(n);
});

it.each([-1, 241, 1.5])('refuses bakingLockMinutes %s', async (n) => {
	const d = await db();
	await updateSettings(d, { businessName: 'X', currency: 'USD', timezone: 'UTC' });
	try {
		await updateSettings(d, { bakingLockMinutes: n });
		expect.unreachable();
	} catch (e) {
		expect((e as ValidationError).fields.bakingLockMinutes).toBe(
			'Baking view auto-lock must be a whole number of minutes from 0 to 240'
		);
	}
});

it.each([0, 100])('accepts marginWarningPercent %i', async (n) => {
	const d = await db();
	await updateSettings(d, { businessName: 'X', currency: 'USD', timezone: 'UTC' });
	expect((await updateSettings(d, { marginWarningPercent: n })).marginWarningPercent).toBe(n);
});

it.each([-1, 101, 2.5])('refuses marginWarningPercent %s', async (n) => {
	const d = await db();
	await updateSettings(d, { businessName: 'X', currency: 'USD', timezone: 'UTC' });
	try {
		await updateSettings(d, { marginWarningPercent: n });
		expect.unreachable();
	} catch (e) {
		expect((e as ValidationError).fields.marginWarningPercent).toBe(
			'Margin warning must be a whole number from 0 to 100'
		);
	}
});

it('refuses a tax rate over 25%', async () => {
	const d = await db();
	await expect(
		updateSettings(d, {
			businessName: 'B',
			currency: 'USD',
			timezone: 'UTC',
			taxRateBps: 2501
		})
	).rejects.toThrow('Tax rate must be 0 to 25%');
});
