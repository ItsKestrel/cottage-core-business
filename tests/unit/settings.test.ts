import { openDb } from '../../src/lib/server/db';
import { ValidationError } from '../../src/lib/server/errors';
import { getSettings, hasOwner, updateSettings } from '../../src/lib/server/settings';

const db = () => openDb(':memory:');
it('starts with no settings and no owner', () => {
	const d = db();
	expect(getSettings(d)).toBeNull();
	expect(hasOwner(d)).toBe(false);
});
it('updateSettings creates row with autoLock default 5', () => {
	const d = db();
	const s = updateSettings(d, {
		businessName: 'Quinn Bakes',
		currency: 'USD',
		timezone: 'America/Chicago'
	});
	expect(s).toEqual({
		businessName: 'Quinn Bakes',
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
])('rejects %o', (patch, field) => {
	const d = db();
	updateSettings(d, { businessName: 'X', currency: 'USD', timezone: 'UTC' });
	try {
		updateSettings(d, patch as any);
		expect.unreachable();
	} catch (e) {
		expect(e).toBeInstanceOf(ValidationError);
		expect((e as ValidationError).fields).toHaveProperty(field);
	}
});

it('updateSettings ignores unknown keys', () => {
	const d = db();
	const s = updateSettings(d, {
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
	expect(getSettings(d)).toEqual(s);
});

it('barcodeLookup defaults to false and round-trips', () => {
	const d = db();
	updateSettings(d, { businessName: 'X', currency: 'USD', timezone: 'UTC' });
	expect(getSettings(d)!.barcodeLookup).toBe(false);
	updateSettings(d, { barcodeLookup: true });
	expect(getSettings(d)!.barcodeLookup).toBe(true);
	updateSettings(d, { barcodeLookup: false });
	expect(getSettings(d)!.barcodeLookup).toBe(false);
});

it('baking lock and margin warning default to 60 and 30', () => {
	const d = db();
	updateSettings(d, { businessName: 'X', currency: 'USD', timezone: 'UTC' });
	expect(getSettings(d)).toMatchObject({ marginWarningPercent: 30, bakingLockMinutes: 60 });
});

it.each([0, 240])('accepts bakingLockMinutes %i', (n) => {
	const d = db();
	updateSettings(d, { businessName: 'X', currency: 'USD', timezone: 'UTC' });
	expect(updateSettings(d, { bakingLockMinutes: n }).bakingLockMinutes).toBe(n);
});

it.each([-1, 241, 1.5])('refuses bakingLockMinutes %s', (n) => {
	const d = db();
	updateSettings(d, { businessName: 'X', currency: 'USD', timezone: 'UTC' });
	try {
		updateSettings(d, { bakingLockMinutes: n });
		expect.unreachable();
	} catch (e) {
		expect((e as ValidationError).fields.bakingLockMinutes).toBe(
			'Baking view auto-lock must be a whole number of minutes from 0 to 240'
		);
	}
});

it.each([0, 100])('accepts marginWarningPercent %i', (n) => {
	const d = db();
	updateSettings(d, { businessName: 'X', currency: 'USD', timezone: 'UTC' });
	expect(updateSettings(d, { marginWarningPercent: n }).marginWarningPercent).toBe(n);
});

it.each([-1, 101, 2.5])('refuses marginWarningPercent %s', (n) => {
	const d = db();
	updateSettings(d, { businessName: 'X', currency: 'USD', timezone: 'UTC' });
	try {
		updateSettings(d, { marginWarningPercent: n });
		expect.unreachable();
	} catch (e) {
		expect((e as ValidationError).fields.marginWarningPercent).toBe(
			'Margin warning must be a whole number from 0 to 100'
		);
	}
});

it('refuses a tax rate over 25%', () => {
	const d = db();
	expect(() =>
		updateSettings(d, {
			businessName: 'B',
			currency: 'USD',
			timezone: 'UTC',
			taxRateBps: 2501
		})
	).toThrow('Tax rate must be 0 to 25%');
});
