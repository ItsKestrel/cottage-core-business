export type BarcodeFormat = 'ean_13' | 'ean_8' | 'upc_a' | 'upc_e';

export const BAD_BARCODE = "That barcode didn't read right - try again";

const PRINTABLE = /^[\x21-\x7e]{1,64}$/;

// GTIN check digit: weights 3,1,3,... counted from the rightmost data digit.
function gtinCheckDigit(data: string): number {
	let sum = 0;
	for (let i = 0; i < data.length; i++) {
		const digit = Number(data[data.length - 1 - i]);
		sum += digit * (i % 2 === 0 ? 3 : 1);
	}
	return (10 - (sum % 10)) % 10;
}

function hasValidCheckDigit(code: string): boolean {
	return gtinCheckDigit(code.slice(0, -1)) === Number(code[code.length - 1]);
}

// Expands the 6 UPC-E digits (X1..X6) with number system NS into an 11-digit UPC-A body.
function expandUpcE(ns: string, x: string): string {
	const [x1, x2, x3, x4, x5, x6] = x;
	switch (x6) {
		case '0':
		case '1':
		case '2':
			return `${ns}${x1}${x2}${x6}0000${x3}${x4}${x5}`;
		case '3':
			return `${ns}${x1}${x2}${x3}00000${x4}${x5}`;
		case '4':
			return `${ns}${x1}${x2}${x3}${x4}00000${x5}`;
		default:
			return `${ns}${x1}${x2}${x3}${x4}${x5}0000${x6}`;
	}
}

// Returns the 13-digit GTIN for a 6-, 7- or 8-digit UPC-E code, or null if an 8-digit
// code's check digit does not match. A 6-digit code assumes number system 0.
function upcEToGtin(code: string): string | null {
	const hasNs = code.length >= 7;
	const ns = hasNs ? code[0] : '0';
	const x = code.slice(hasNs ? 1 : 0, hasNs ? 7 : 6);
	const upcA11 = expandUpcE(ns, x);
	const checkDigit = gtinCheckDigit(upcA11);
	if (code.length === 8 && checkDigit !== Number(code[7])) return null;
	return '0' + upcA11 + String(checkDigit);
}

function validGtin(code: string): string | null {
	return hasValidCheckDigit(code) ? code : null;
}

export function normalizeBarcode(raw: string, format?: BarcodeFormat): string | null {
	const code = raw.replace(/[\s-]/g, '');
	if (code === '') return null;

	if (!PRINTABLE.test(code)) return null;
	if (!/^\d+$/.test(code)) return code;

	switch (code.length) {
		case 6:
		case 7:
			return format === 'upc_e' ? upcEToGtin(code) : code;
		case 8: {
			// Whatever the format: a UPC-E check digit often also passes as EAN-8, so a valid
			// UPC-E wins. Typed and scanned reads of the same code then store the same string.
			const upcE = code[0] === '0' || code[0] === '1' ? upcEToGtin(code) : null;
			return upcE ?? validGtin(code);
		}
		case 12:
			return validGtin('0' + code);
		case 13:
			return validGtin(code);
		case 14:
			if (code[0] === '0') return validGtin(code.slice(1));
			return validGtin(code);
		default:
			return code;
	}
}

export function displayBarcode(code: string): string {
	return code.length === 13 && code[0] === '0' ? code.slice(1) : code;
}
