// How the Package screen counts packs of a product: "2 dozen", "18 2-packs", "3 boxes".
// No money here.

/** The last word of a product name when it names a kind of pack. */
const PACK_WORD = /^(dozen|half-dozen|\d+-pack|pack|box|bag|tin|jar|tray|bundle|sleeve|sampler)$/;

/** "dozen" for "Assorted dozen", "2-packs" for 2 of "Chocolate chip 2-pack", else "pack(s)". */
export function packWord(productName: string, packs: number): string {
	const words = productName.trim().toLowerCase().split(/\s+/);
	const last = words.length > 1 ? words[words.length - 1] : '';
	const word = PACK_WORD.test(last) ? last : 'pack';
	if (packs === 1 || word === 'dozen') return word;
	return /(ch|sh|s|x|z)$/.test(word) ? `${word}es` : `${word}s`;
}
