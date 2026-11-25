import { BAD_BARCODE, displayBarcode, normalizeBarcode } from '../../src/lib/barcodes';

describe('normalizeBarcode', () => {
	it('stores UPC-A and EAN-13 of the same product the same way', () => {
		expect(normalizeBarcode('036000291452')).toBe('0036000291452');
		expect(normalizeBarcode('0036000291452')).toBe('0036000291452');
		expect(normalizeBarcode('036000291452', 'upc_a')).toBe('0036000291452');
		expect(normalizeBarcode(' 0 36000-29145 2 ')).toBe('0036000291452');
		expect(normalizeBarcode('00036000291452')).toBe('0036000291452');
	});
	it('keeps EAN-13 and EAN-8', () => {
		expect(normalizeBarcode('4006381333931', 'ean_13')).toBe('4006381333931');
		expect(normalizeBarcode('96385074')).toBe('96385074');
		expect(normalizeBarcode('96385074', 'ean_8')).toBe('96385074');
	});
	it('expands UPC-E', () => {
		expect(normalizeBarcode('04252614')).toBe('0042100005264');
		expect(normalizeBarcode('04252614', 'upc_e')).toBe('0042100005264');
		expect(normalizeBarcode('425261', 'upc_e')).toBe('0042100005264');
		expect(normalizeBarcode('0425261', 'upc_e')).toBe('0042100005264');
	});
	it('stores an 8-digit UPC-E the same whether typed or scanned', () => {
		// X6 is 5-9, so this code's check digit is also a valid EAN-8 check digit.
		expect(normalizeBarcode('01234565')).toBe('0012345000065');
		expect(normalizeBarcode('01234565', 'upc_e')).toBe('0012345000065');
		expect(normalizeBarcode('01234565', 'ean_8')).toBe('0012345000065');
	});
	it('keeps an 8-digit code starting 0 or 1 as EAN-8 when it is not a valid UPC-E', () => {
		expect(normalizeBarcode('04252610')).toBe('04252610');
		expect(normalizeBarcode('04252610', 'upc_e')).toBe('04252610');
		expect(normalizeBarcode('04252610', 'ean_8')).toBe('04252610');
	});
	it('keeps a 6- or 7-digit code as typed without a format', () => {
		expect(normalizeBarcode('425261')).toBe('425261');
		expect(normalizeBarcode('0425261')).toBe('0425261');
	});
	it('reads GTIN-14', () => {
		expect(normalizeBarcode('10036000291459')).toBe('10036000291459');
		expect(normalizeBarcode('10036000291458')).toBeNull();
	});
	it('rejects a bad check digit', () => {
		expect(normalizeBarcode('036000291453')).toBeNull();
		expect(normalizeBarcode('4006381333932')).toBeNull();
		expect(normalizeBarcode('96385075')).toBeNull();
		expect(normalizeBarcode('20123450')).toBeNull();
		expect(normalizeBarcode('20123450', 'ean_8')).toBeNull();
	});
	it('keeps other codes as typed and rejects junk', () => {
		expect(normalizeBarcode('12345')).toBe('12345');
		expect(normalizeBarcode('ABC-123')).toBe('ABC123');
		expect(normalizeBarcode('')).toBeNull();
		expect(normalizeBarcode('   ')).toBeNull();
		expect(normalizeBarcode('é')).toBeNull();
		expect(normalizeBarcode('x'.repeat(65))).toBeNull();
		expect(normalizeBarcode('1'.repeat(64))).toBe('1'.repeat(64));
		expect(normalizeBarcode('1'.repeat(65))).toBeNull();
	});
});

describe('displayBarcode', () => {
	it('shows UPC-A as its 12 printed digits', () => {
		expect(displayBarcode('0036000291452')).toBe('036000291452');
		expect(displayBarcode('4006381333931')).toBe('4006381333931');
		expect(displayBarcode('96385074')).toBe('96385074');
	});
	it('has the shared error copy', () => {
		expect(BAD_BARCODE).toBe("That barcode didn't read right - try again");
	});
});
