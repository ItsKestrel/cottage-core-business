/** How far a horizontal move must go before it counts as a drag, not a tap. */
const START_PX = 10;

/**
 * What a swipe on a cart line does so far: nothing (a tap or a scroll), a drag in progress,
 * or a removal once it passes half the line's width. Left and right work the same.
 */
export function swipeOutcome(dx: number, dy: number, width: number): 'none' | 'drag' | 'remove' {
	if (Math.abs(dx) < START_PX || Math.abs(dy) > Math.abs(dx)) return 'none';
	return Math.abs(dx) >= width / 2 ? 'remove' : 'drag';
}
