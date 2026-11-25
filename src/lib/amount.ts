const VULGAR: Record<string, number> = {
	'½': 1 / 2,
	'⅓': 1 / 3,
	'⅔': 2 / 3,
	'¼': 1 / 4,
	'¾': 3 / 4,
	'⅛': 1 / 8,
	'⅜': 3 / 8,
	'⅝': 5 / 8,
	'⅞': 7 / 8,
	'⅕': 1 / 5,
	'⅖': 2 / 5,
	'⅗': 3 / 5,
	'⅘': 4 / 5,
	'⅙': 1 / 6,
	'⅚': 5 / 6
};
const GLYPHS = Object.keys(VULGAR).join('');

const DECIMAL = /^(\d+\.?\d*|\.\d+)$/;
const FRACTION = /^(\d+)\/(\d+)$/;
const MIXED = /^(\d+)(?:\s+|-)(\d+)\/(\d+)$/;
const GLYPH_ONLY = new RegExp(`^([${GLYPHS}])$`);
const WHOLE_GLYPH = new RegExp(String.raw`^(\d+)\s*([${GLYPHS}])$`);

/**
 * Reads an amount typed by a person: "2", "1.5", ".5", "1/2", "1 1/2", "1-1/2", "1/2" as a
 * vulgar fraction ("½", "1½", "1 ½"). Anything else (hex, exponents, zero denominators, text)
 * is null. The result may be zero or negative-free; callers check it is > 0.
 */
export function parseAmount(text: string): number | null {
	const t = text.trim();
	if (t === '') return null;
	let m: RegExpMatchArray | null;
	let n: number;
	if (DECIMAL.test(t)) n = Number(t);
	else if ((m = t.match(FRACTION))) {
		if (Number(m[2]) === 0) return null;
		n = Number(m[1]) / Number(m[2]);
	} else if ((m = t.match(MIXED))) {
		if (Number(m[3]) === 0) return null;
		n = Number(m[1]) + Number(m[2]) / Number(m[3]);
	} else if ((m = t.match(GLYPH_ONLY))) n = VULGAR[m[1]];
	else if ((m = t.match(WHOLE_GLYPH))) n = Number(m[1]) + VULGAR[m[2]];
	else return null;
	return Number.isFinite(n) ? n : null;
}
