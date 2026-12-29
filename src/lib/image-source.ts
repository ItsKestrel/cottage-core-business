import type { ImageSource, Transport } from './impl/types';

/**
 * Keeps one image on screen up to date: asks the transport for it, and releases each answer once it
 * is no longer shown. `onsrc` gets the address to show, or null for nothing yet.
 */
export function followImage(
	transport: Pick<Transport, 'image'>,
	onsrc: (src: string | null) => void
) {
	let current: ImageSource | null = null;
	let shown: { path: string | null; version: number } | null = null;
	// Counts what was asked for, so an answer that has been overtaken is known.
	let asked = 0;

	function set(next: ImageSource | null) {
		const old = current;
		current = next;
		if (next || old) onsrc(next?.src ?? null);
		old?.release();
	}

	return {
		/** Shows the image at `path`; a new `version` means its contents changed. */
		show(path: string | null, version = 0) {
			if (shown && shown.path === path && shown.version === version) return;
			const samePath = shown?.path === path;
			shown = { path, version };
			const mine = ++asked;
			if (path === null) return set(null);
			const answer = transport.image(path);
			if (!(answer instanceof Promise)) return set(answer);
			// A changed photo replaces the old one when it is ready; another record's must not wait.
			if (!samePath) set(null);
			answer.then(
				(next) => (mine === asked ? set(next) : next.release()),
				() => {
					if (mine === asked) set(null);
				}
			);
		},
		stop() {
			asked++;
			shown = null;
			current?.release();
			current = null;
		}
	};
}
