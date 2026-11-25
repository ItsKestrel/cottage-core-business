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
		barcodeLookup: false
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
		barcodeLookup: false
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
