import type { Settings } from './settings';

export type CardId = 'business' | 'tax' | 'cost' | 'locks' | 'barcodes';

export const CARD_FIELDS: Record<CardId, (keyof Settings)[]> = {
	business: ['businessName', 'currency', 'timezone'],
	tax: ['taxMode', 'taxRateBps'],
	cost: ['costWindow', 'marginWarningPercent'],
	locks: ['autoLockMinutes', 'bakingLockMinutes'],
	barcodes: ['barcodeLookup']
};

/** Reads `?edit=` and returns it only when it names one of the page's own cards. */
export function pickEdit(url: URL, cards: CardId[]): CardId | null {
	const e = url.searchParams.get('edit');
	return cards.find((c) => c === e) ?? null;
}
