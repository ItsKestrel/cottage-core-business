import { describe, expect, it } from 'vitest';
import { swipeOutcome } from '../../src/routes/sell/swipe';

describe('swipeOutcome', () => {
	it('ignores small moves and vertical scrolls', () => {
		expect(swipeOutcome(-5, 0, 200)).toBe('none');
		expect(swipeOutcome(5, 0, 200)).toBe('none');
		expect(swipeOutcome(-40, -60, 200)).toBe('none');
		expect(swipeOutcome(40, 60, 200)).toBe('none');
	});
	it('drags a swipe either way short of half the width', () => {
		expect(swipeOutcome(-60, 5, 200)).toBe('drag');
		expect(swipeOutcome(-99, 0, 200)).toBe('drag');
		expect(swipeOutcome(30, 0, 200)).toBe('drag');
		expect(swipeOutcome(99, 0, 200)).toBe('drag');
	});
	it('removes at half the width or more, left or right', () => {
		expect(swipeOutcome(-100, 5, 200)).toBe('remove');
		expect(swipeOutcome(100, 5, 200)).toBe('remove');
		expect(swipeOutcome(160, 0, 200)).toBe('remove');
	});
});
