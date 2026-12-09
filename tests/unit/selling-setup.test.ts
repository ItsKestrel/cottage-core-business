import { ValidationError } from '../../src/lib/core/errors';
import {
	archivePaymentType,
	listPaymentTypes,
	listSavedDiscounts,
	movePaymentType,
	restorePaymentType,
	savePaymentType,
	saveSavedDiscount
} from '../../src/lib/core/selling/setup';
import { openTestDb } from './helpers/db';
import type { CoreDb } from '../../src/lib/core/db/types';

const labels = async (d: CoreDb) => (await listPaymentTypes(d)).map((p) => p.label);

it('adds, renames, reorders and archives payment types', async () => {
	const d = await openTestDb();
	expect(await labels(d)).toEqual(['Cash', 'Card', 'Venmo', 'Other']);
	const zelle = await savePaymentType(d, { label: 'Zelle', isCash: false });
	expect(await labels(d)).toEqual(['Cash', 'Card', 'Venmo', 'Other', 'Zelle']);
	await savePaymentType(d, { id: zelle.id, label: 'Zelle Pay', isCash: false });
	await movePaymentType(d, zelle.id, -1);
	expect(await labels(d)).toEqual(['Cash', 'Card', 'Venmo', 'Zelle Pay', 'Other']);
	await archivePaymentType(d, zelle.id);
	expect(await labels(d)).toEqual(['Cash', 'Card', 'Venmo', 'Other']);
	expect(await listPaymentTypes(d, { includeArchived: true })).toHaveLength(5);
	await restorePaymentType(d, zelle.id);
	expect(await labels(d)).toContain('Zelle Pay');
});

it('refuses a duplicate payment type name', async () => {
	const d = await openTestDb();
	await expect(savePaymentType(d, { label: ' card ', isCash: false })).rejects.toThrow(
		'A payment type already has this name'
	);
	await expect(savePaymentType(d, { label: '  ', isCash: false })).rejects.toThrow('Enter a name');
});

it('saves a 10% saved discount as 1000 bps', async () => {
	const d = await openTestDb();
	const s = await saveSavedDiscount(d, { label: 'Friends', kind: 'percent', value: 1000 });
	expect(s).toMatchObject({ label: 'Friends', kind: 'percent', value: 1000 });
	expect(await listSavedDiscounts(d)).toHaveLength(1);
});

it('refuses a 0 or over-100 percent', async () => {
	const d = await openTestDb();
	for (const value of [0, 10001]) {
		try {
			await saveSavedDiscount(d, { label: 'X', kind: 'percent', value });
			throw new Error('should have thrown');
		} catch (e) {
			expect(e).toBeInstanceOf(ValidationError);
			expect((e as ValidationError).fields.value).toBe(
				'Percent must be more than 0 and at most 100'
			);
		}
	}
	await expect(saveSavedDiscount(d, { label: 'X', kind: 'amount', value: 0 })).rejects.toThrow(
		'Amount must be more than 0'
	);
});
