import { openDb } from '../../src/lib/server/db';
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

const labels = async (d: ReturnType<typeof openDb>) => (await listPaymentTypes(d)).map((p) => p.label);

it('adds, renames, reorders and archives payment types', async () => {
	const d = openDb(':memory:');
	expect(labels(d)).toEqual(['Cash', 'Card', 'Venmo', 'Other']);
	const zelle = await savePaymentType(d, { label: 'Zelle', isCash: false });
	expect(labels(d)).toEqual(['Cash', 'Card', 'Venmo', 'Other', 'Zelle']);
	await savePaymentType(d, { id: zelle.id, label: 'Zelle Pay', isCash: false });
	await movePaymentType(d, zelle.id, -1);
	expect(labels(d)).toEqual(['Cash', 'Card', 'Venmo', 'Zelle Pay', 'Other']);
	await archivePaymentType(d, zelle.id);
	expect(labels(d)).toEqual(['Cash', 'Card', 'Venmo', 'Other']);
	expect(listPaymentTypes(d, { includeArchived: true })).toHaveLength(5);
	await restorePaymentType(d, zelle.id);
	expect(labels(d)).toContain('Zelle Pay');
});

it('refuses a duplicate payment type name', () => {
	const d = openDb(':memory:');
	expect(() => savePaymentType(d, { label: ' card ', isCash: false })).toThrow(
		'A payment type already has this name'
	);
	expect(() => savePaymentType(d, { label: '  ', isCash: false })).toThrow('Enter a name');
});

it('saves a 10% saved discount as 1000 bps', async () => {
	const d = openDb(':memory:');
	const s = await saveSavedDiscount(d, { label: 'Friends', kind: 'percent', value: 1000 });
	expect(s).toMatchObject({ label: 'Friends', kind: 'percent', value: 1000 });
	expect(listSavedDiscounts(d)).toHaveLength(1);
});

it('refuses a 0 or over-100 percent', async () => {
	const d = openDb(':memory:');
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
	expect(() => saveSavedDiscount(d, { label: 'X', kind: 'amount', value: 0 })).toThrow(
		'Amount must be more than 0'
	);
});
