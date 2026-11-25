import { describe, expect, it } from 'vitest';
import { shortWarningTag } from '../../src/lib/recipe-tags';

describe('shortWarningTag', () => {
	it('shortens a volume conversion warning', () => {
		const message =
			'Flour, all-purpose: Add how much 1 cup weighs to use volume units for this item';
		expect(shortWarningTag({ kind: 'conversion', message }, 'Flour, all-purpose')).toBe(
			'Add how much 1 cup weighs'
		);
	});

	it('shortens an each-unit conversion warning', () => {
		const message = 'Eggs: Add how much one weighs to use weight units for this item';
		expect(shortWarningTag({ kind: 'conversion', message }, 'Eggs')).toBe(
			'Add how much one weighs'
		);
	});

	it('shortens a short warning to what is on hand', () => {
		const message = 'Short on Baking soda: need 1 tsp, have 0 tsp';
		expect(shortWarningTag({ kind: 'short', message }, 'Baking soda')).toBe('Short: have 0 tsp');
	});

	it('keeps an item name with a colon or comma intact', () => {
		const message = 'Short on Milk: 2%, whole: need 1.5 cup, have 0.25 cup';
		expect(shortWarningTag({ kind: 'short', message }, 'Milk: 2%, whole')).toBe(
			'Short: have 0.25 cup'
		);
	});

	it('falls back to the message without the item name', () => {
		expect(shortWarningTag({ kind: 'conversion', message: 'Sugar: Something new' }, 'Sugar')).toBe(
			'Something new'
		);
		expect(shortWarningTag({ kind: 'short', message: 'Sugar: Out of stock' }, 'Sugar')).toBe(
			'Out of stock'
		);
		expect(shortWarningTag({ kind: 'short', message: 'Odd message' }, 'Sugar')).toBe('Odd message');
	});
});
