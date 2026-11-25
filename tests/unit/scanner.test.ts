const zxing = vi.hoisted(() => ({
	prepare: vi.fn(),
	purge: vi.fn(),
	detect: vi.fn()
}));
vi.mock('barcode-detector/ponyfill', () => ({
	prepareZXingModule: zxing.prepare,
	purgeZXingModule: zxing.purge,
	BarcodeDetector: class {
		detect = zxing.detect;
	}
}));

import {
	NO_CAMERA_HTTPS,
	SCAN_FORMATS,
	cameraErrorMessage,
	createDeduper,
	loadDetector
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
		expect(ok('A', 0)).toBe(true);
		expect(ok('B', 100)).toBe(true);
		expect(ok('A', 200)).toBe(false);
		expect(ok('A', 1300)).toBe(true);
	});
	it('does not re-add two codes in view at once, frame after frame', () => {
		const ok = createDeduper(1000);
		expect(ok('A', 0)).toBe(true);
		expect(ok('B', 0)).toBe(true);
		for (let now = 150; now < 3000; now += 150) {
			expect(ok('B', now)).toBe(false);
			expect(ok('A', now)).toBe(false);
		}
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

describe('loadDetector (ponyfill path)', () => {
	beforeEach(() => {
		zxing.prepare.mockReset();
		zxing.purge.mockReset();
		zxing.detect.mockReset();
	});

	it('loads the self-hosted wasm up front and fails when it cannot', async () => {
		zxing.prepare.mockRejectedValueOnce(new Error('wasm fetch failed'));
		await expect(loadDetector()).rejects.toThrow('wasm fetch failed');
		const opts = zxing.prepare.mock.calls[0][0];
		expect(opts.fireImmediately).toBe(true);
		expect(opts.overrides.locateFile('zxing_reader.wasm', '/x/')).toMatch(/zxing_reader.*\.wasm/);
		expect(opts.overrides.locateFile('other.js', '/x/')).toBe('/x/other.js');
		// The failed module is purged and not cached, so the next open tries again.
		expect(zxing.purge).toHaveBeenCalled();
		zxing.prepare.mockResolvedValueOnce({});
		zxing.detect.mockResolvedValue([{ rawValue: '4006381333931', format: 'ean_13' }]);
		const detector = await loadDetector();
		expect(zxing.prepare).toHaveBeenCalledTimes(2);
		await expect(detector.detect({} as ImageBitmap)).resolves.toHaveLength(1);
	});

	it('drops a detector whose detect reports the service unavailable', async () => {
		zxing.prepare.mockResolvedValue({});
		const first = await loadDetector();
		zxing.detect.mockRejectedValueOnce(new DOMException('gone', 'NotSupportedError'));
		await expect(first.detect({} as ImageBitmap)).rejects.toMatchObject({
			name: 'NotSupportedError'
		});
		expect(zxing.purge).toHaveBeenCalled();
		const second = await loadDetector();
		expect(second).not.toBe(first);
	});
});
