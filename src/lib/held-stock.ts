// Stock held for open orders. Pure, because the selling screen works this out on the device.

/** What is free once `held` is set aside: fresh stock is held first, then frozen. */
export function freeStock(
	fresh: number,
	frozen: number,
	held: number
): { freeFresh: number; freeFrozen: number } {
	const fromFresh = Math.min(Math.max(fresh, 0), held);
	return {
		freeFresh: Math.max(0, fresh - held),
		freeFrozen: Math.max(0, frozen - (held - fromFresh))
	};
}

/** The selling tile's count line. */
export function tileText(freeFresh: number, freeFrozen: number, held: number): string {
	const base =
		freeFresh > 0
			? `${freeFresh} left`
			: freeFrozen > 0
				? `Sold out · ${freeFrozen} frozen`
				: 'Sold out';
	return held > 0 ? `${base} · ${held} held` : base;
}

/** " · 6 held" for stock text, or nothing when none is held. */
export const heldText = (held: number): string => (held > 0 ? ` · ${held} held` : '');
