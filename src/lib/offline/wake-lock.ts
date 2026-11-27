/** Keeps the screen awake while the page is visible. Does nothing where the API is missing. */

type Sentinel = { release(): Promise<void> };
type WakeNav = { wakeLock?: { request(type: 'screen'): Promise<Sentinel> } };
type WakeDoc = {
	visibilityState: string;
	addEventListener(type: 'visibilitychange', fn: () => void): void;
	removeEventListener(type: 'visibilitychange', fn: () => void): void;
};

export function keepAwake(
	nav: WakeNav = navigator as WakeNav,
	doc: WakeDoc = document
): () => void {
	const lock = nav.wakeLock;
	if (!lock) return () => {};
	let held: Sentinel | undefined;
	let stopped = false;
	let asking = false;

	const ask = () => {
		if (stopped || asking || held || doc.visibilityState !== 'visible') return;
		asking = true;
		lock.request('screen').then(
			(sentinel) => {
				asking = false;
				// Cleaned up while the request was in flight: don't leak the lock.
				if (stopped) void sentinel.release().catch(() => {});
				else held = sentinel;
			},
			() => {
				asking = false;
			}
		);
	};
	const onChange = () => {
		// The browser drops the lock when the page is hidden.
		if (doc.visibilityState !== 'visible') held = undefined;
		else ask();
	};

	doc.addEventListener('visibilitychange', onChange);
	ask();
	return () => {
		stopped = true;
		doc.removeEventListener('visibilitychange', onChange);
		const s = held;
		held = undefined;
		if (s) void s.release().catch(() => {});
	};
}
