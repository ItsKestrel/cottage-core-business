import { cascadeMessage } from '../../src/lib/cascade-message';

describe('cascadeMessage', () => {
	it('names make sessions and packs', () => {
		expect(cascadeMessage({ sessions: 1, packs: 2 })).toBe(
			'This changed costs for 1 make session and 2 packs'
		);
		expect(cascadeMessage({ sessions: 3, packs: 1 })).toBe(
			'This changed costs for 3 make sessions and 1 pack'
		);
	});

	it('is null when nothing changed', () => {
		expect(cascadeMessage({ sessions: 0, packs: 0 })).toBeNull();
		expect(cascadeMessage(null)).toBeNull();
	});
});
