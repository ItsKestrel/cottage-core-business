/** The newest action a device has sent: when by its own clock, and when by the server's. */
export type LastAction = { at: number; time: number } | null;

/**
 * When each action of a batch was done, by the server's clock: never in the future, and in the
 * order given. A device's clock can be put right between two actions, and a count must not end up
 * after the sale that followed it. One is moved forward for that, never back, so a clock that was
 * years behind can't take good work with it.
 */
export function actionTimes(
	ats: number[],
	offset: number,
	now: number,
	last: LastAction
): number[] {
	let before = -Infinity;
	return ats.map((at, i) => {
		// What waited for the person is older than the last one sent, and keeps its own time.
		const floor = last && at > last.at ? last.time + 1 : -Infinity;
		// Room is left before now for those that follow.
		const latest = now - (ats.length - 1 - i);
		before = Math.min(Math.max(at + offset, floor, before + 1), latest);
		return before;
	});
}
