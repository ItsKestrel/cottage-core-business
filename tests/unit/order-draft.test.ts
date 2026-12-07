import {
	blankDraft,
	fallbackCents,
	lineCents,
	priceDraft,
	type DraftLine
} from '../../src/routes/(app)/orders/draft';

const line = (over: Partial<DraftLine>): DraftLine => ({
	key: 'k',
	id: '',
	kind: 'product',
	productId: 'p',
	name: 'Cookie',
	qty: 2,
	price: '',
	menuCents: 350,
	storedCents: null,
	recipeId: '',
	roughCost: '',
	taxable: false,
	...over
});

describe('a blank price in the draft', () => {
	it('on a kept line previews its saved price, not the menu price', () => {
		const kept = line({ id: 'saved-line', storedCents: 300 });
		expect(fallbackCents(kept)).toBe(300);
		expect(lineCents(kept)).toBe(300);
		const d = { ...blankDraft(), lines: [kept] };
		expect(priceDraft(d, { mode: 'off', rateBps: 0 }).totalCents).toBe(600);
	});

	it('on a new product line previews the menu price', () => {
		expect(lineCents(line({}))).toBe(350);
		expect(fallbackCents(line({ menuCents: null }))).toBeNull();
	});

	it('a typed price wins over both', () => {
		expect(lineCents(line({ id: 'x', storedCents: 300, price: '4.25' }))).toBe(425);
	});
});
