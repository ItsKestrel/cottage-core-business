import { ValidationError } from '../../src/lib/server/errors';
import { readOrderForm, toOrderInput } from '../../src/lib/server/orders/form';

type Line = Record<string, string>;
const form = (fields: Record<string, string>, lines: Line[] = []) => {
	const fd = new FormData();
	for (const [k, v] of Object.entries(fields)) fd.set(k, v);
	for (const l of lines)
		for (const k of [
			'id',
			'kind',
			'productId',
			'description',
			'qty',
			'price',
			'recipeId',
			'taxable'
		])
			fd.append(`line.${k}`, l[k] ?? '');
	return fd;
};

const header = {
	customerName: ' Jane Doe ',
	customerPhone: '555-0142',
	customerEmail: '',
	customerNotes: 'nut allergy',
	dueDate: '2026-12-13',
	dueTime: '14:00',
	fulfilment: 'pickup',
	dueNote: 'side door',
	notes: 'Birthday',
	discountKind: '',
	discountValue: '',
	taxRate: ''
};

describe('readOrderForm and toOrderInput', () => {
	it('round-trip a product line and a custom line', () => {
		const v = readOrderForm(
			form(header, [
				{ id: 'line-1', kind: 'product', productId: 'p1', qty: '2', price: '3.50', taxable: '1' },
				{
					kind: 'custom',
					description: 'Name piping',
					qty: '1',
					price: '5.00',
					recipeId: 'r1',
					taxable: '0'
				}
			])
		);
		expect(v.lines).toHaveLength(2);
		const input = toOrderInput(v);
		expect(input).toMatchObject({
			customer: { name: 'Jane Doe', phone: '555-0142', email: '', notes: 'nut allergy' },
			dueDate: '2026-12-13',
			dueTime: '14:00',
			fulfilment: 'pickup',
			dueNote: 'side door',
			notes: 'Birthday',
			discount: null,
			taxRateOverrideBps: null
		});
		expect(input.lines).toEqual([
			{
				kind: 'product',
				id: 'line-1',
				productId: 'p1',
				qty: 2,
				priceCents: 350,
				discount: null
			},
			{
				kind: 'custom',
				description: 'Name piping',
				qty: 1,
				priceCents: 500,
				recipeId: 'r1',
				taxable: false,
				discount: null
			}
		]);
		// Read back from what the form shows, it is the same order.
		const again = new FormData();
		for (const [k, val] of Object.entries(v)) if (typeof val === 'string') again.set(k, val);
		for (const l of v.lines)
			for (const [k, val] of Object.entries(l))
				again.append(`line.${k}`, typeof val === 'boolean' ? (val ? '1' : '0') : val);
		expect(toOrderInput(readOrderForm(again))).toEqual(input);
	});

	it('a blank price on a product line means the product price', () => {
		const input = toOrderInput(
			readOrderForm(form(header, [{ kind: 'product', productId: 'p1', qty: '3', price: '' }]))
		);
		expect(input.lines[0]).toEqual({ kind: 'product', productId: 'p1', qty: 3, discount: null });
		expect('priceCents' in input.lines[0]).toBe(false);
	});

	it("taxRate '' gives null, and '6.5' gives 650", () => {
		expect(toOrderInput(readOrderForm(form(header))).taxRateOverrideBps).toBeNull();
		expect(
			toOrderInput(readOrderForm(form({ ...header, taxRate: '6.5' }))).taxRateOverrideBps
		).toBe(650);
	});

	it("discount percent '10' gives { kind: 'percent', bps: 1000 }", () => {
		const v = readOrderForm(form({ ...header, discountKind: 'percent', discountValue: '10' }));
		expect(toOrderInput(v).discount).toEqual({ kind: 'percent', bps: 1000 });
		const amt = readOrderForm(form({ ...header, discountKind: 'amount', discountValue: '2.50' }));
		expect(toOrderInput(amt).discount).toEqual({ kind: 'amount', cents: 250 });
	});

	it('names what it cannot read', () => {
		try {
			toOrderInput(
				readOrderForm(
					form({ ...header, taxRate: 'lots', discountKind: 'percent', discountValue: 'x' }, [
						{ kind: 'product', productId: 'p1', qty: '1.5', price: 'abc' }
					])
				)
			);
			expect.unreachable();
		} catch (e) {
			expect(e).toBeInstanceOf(ValidationError);
			expect(Object.keys((e as ValidationError).fields).sort()).toEqual([
				'discount',
				'lines',
				'taxRate'
			]);
		}
	});

	it('a blank time is no time, and start status is new unless confirmed', () => {
		expect(toOrderInput(readOrderForm(form({ ...header, dueTime: '' }))).dueTime).toBeNull();
		expect(readOrderForm(form(header)).status).toBe('new');
		expect(readOrderForm(form({ ...header, status: 'confirmed' })).status).toBe('confirmed');
		expect(readOrderForm(form({ ...header, status: 'ready' })).status).toBe('new');
	});
});
