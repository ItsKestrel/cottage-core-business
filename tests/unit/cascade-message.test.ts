import { cascadeMessage } from '../../src/lib/cascade-message';

describe('cascadeMessage', () => {
	it('names make sessions and packs', () => {
		expect(cascadeMessage({ sessions: 1, packs: 2, sales: 0, orders: 0 })).toBe(
			'This changed costs for 1 make session and 2 packs'
		);
		expect(cascadeMessage({ sessions: 3, packs: 1, sales: 0, orders: 0 })).toBe(
			'This changed costs for 3 make sessions and 1 pack'
		);
	});

	it('is null when nothing changed', () => {
		expect(cascadeMessage({ sessions: 0, packs: 0, sales: 0, orders: 0 })).toBeNull();
		expect(cascadeMessage(null)).toBeNull();
	});

	it('lists only the non-zero parts, joined with and', () => {
		expect(cascadeMessage({ sessions: 2, packs: 0, sales: 41, orders: 0 })).toBe(
			'This changed costs for 2 make sessions and 41 sales'
		);
		expect(cascadeMessage({ sessions: 1, packs: 1, sales: 1, orders: 0 })).toBe(
			'This changed costs for 1 make session, 1 pack and 1 sale'
		);
		expect(cascadeMessage({ sessions: 0, packs: 1, sales: 0, orders: 0 })).toBe(
			'This changed costs for 1 pack'
		);
	});

	it('names picked-up orders', () => {
		expect(cascadeMessage({ sessions: 0, packs: 1, sales: 3, orders: 2 })).toBe(
			'This changed costs for 1 pack, 3 sales and 2 orders'
		);
		expect(cascadeMessage({ sessions: 0, packs: 0, sales: 0, orders: 1 })).toBe(
			'This changed costs for 1 order'
		);
	});
});
