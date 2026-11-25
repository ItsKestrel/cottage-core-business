import {
	NO_CAMERA_HTTPS,
	SCAN_FORMATS,
	cameraErrorMessage,
	createDeduper
} from '../../src/lib/scanner';

describe('createDeduper', () => {
	it('accepts a code once while it stays in view', () => {
		const ok = createDeduper(1000);
		expect(ok('A', 0)).toBe(true);
		expect(ok('A', 150)).toBe(false);
		// Seen every frame (150 ms apart) well past the gap: it never left, so never again.
		for (let now = 300; now < 3000; now += 150) expect(ok('A', now)).toBe(false);
		expect(ok('A', 3000)).toBe(false);
	});
	it('accepts the same code again after it left the view for over a second', () => {
		const ok = createDeduper(1000);
		ok('A', 0);
		expect(ok('A', 1200)).toBe(true);
	});
	it('does not re-accept at exactly the gap', () => {
		const ok = createDeduper(1000);
		ok('A', 0);
		expect(ok('A', 1000)).toBe(false);
	});
	it('accepts a different code at once', () => {
		const ok = createDeduper(1000);
		ok('A', 0);
		expect(ok('B', 100)).toBe(true);
		expect(ok('A', 200)).toBe(true);
	});
});

describe('camera messages', () => {
	it('explains camera errors', () => {
		expect(cameraErrorMessage(new DOMException('x', 'NotAllowedError'))).toBe(
			'Camera permission was denied. Allow it in your browser settings, or type the barcode.'
		);
		expect(cameraErrorMessage(new DOMException('x', 'NotFoundError'))).toBe(
			'No camera found - type the barcode instead.'
		);
		expect(cameraErrorMessage(new DOMException('x', 'OverconstrainedError'))).toBe(
			'No camera found - type the barcode instead.'
		);
		expect(cameraErrorMessage(new Error('?'))).toBe(
			"The camera didn't start - type the barcode instead."
		);
		expect(cameraErrorMessage('nope')).toBe("The camera didn't start - type the barcode instead.");
	});
	it('names the https requirement and the formats', () => {
		expect(NO_CAMERA_HTTPS).toBe(
			"The camera needs the app's https:// address - type the barcode instead."
		);
		expect(SCAN_FORMATS).toEqual(['ean_13', 'ean_8', 'upc_a', 'upc_e']);
	});
});
