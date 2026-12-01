/** How far a horizontal move must go before it counts as a drag, not a tap. */
const START_PX = 10;

/**
 * What a swipe on a cart line does so far: nothing (a tap, a scroll or a right swipe),
 * a drag in progress, or a removal once it passes half the line's width.
 */
export function swipeOutcome(dx: number, dy: number, width: number): 'none' | 'drag' | 'remove' {
	if (Math.abs(dx) < START_PX || Math.abs(dy) > Math.abs(dx) || dx > 0) return 'none';
	return dx <= -width / 2 ? 'remove' : 'drag';
}
