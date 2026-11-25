const zxing = vi.hoisted(() => ({
	prepare: vi.fn(),
	purge: vi.fn(),
	setOverrides: vi.fn(),
	detect: vi.fn()
}));
vi.mock('barcode-detector/ponyfill', () => ({
	prepareZXingModule: zxing.prepare,
	purgeZXingModule: zxing.purge,
	setZXingModuleOverrides: zxing.setOverrides,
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

describe('createDeduper across camera sessions', () => {
	it('does not count a code that was in view at close when the camera reopens on it', () => {
		const ok = createDeduper(1000);
		expect(ok('A', 0)).toBe(true);
		ok.close(100);
		// Reopened much later: the time the camera was off is not time out of view.
		ok.reopen(60_000);
		expect(ok('A', 60_100)).toBe(false);
		for (let now = 60_250; now < 63_000; now += 150) expect(ok('A', now)).toBe(false);
	});
	it('counts it again once it has been out of view for over a second in the new session', () => {
		const ok = createDeduper(1000);
		ok('A', 0);
		ok.close(0);
		ok.reopen(60_000);
		expect(ok('A', 61_000)).toBe(false);
		expect(ok('A', 62_100)).toBe(true);
	});
	it('forgets codes that had already left the view before close', () => {
		const ok = createDeduper(1000);
		ok('A', 0);
		ok('B', 4000);
		ok.close(4100);
		ok.reopen(60_000);
		expect(ok('A', 60_050)).toBe(true);
		expect(ok('B', 60_050)).toBe(false);
	});
	it('keeps the state of the first close when closed twice', () => {
		const ok = createDeduper(1000);
		ok('A', 0);
		ok.close(100);
		ok.close(30_000);
		ok.reopen(60_000);
		expect(ok('A', 60_050)).toBe(false);
	});
	it('accepts a new code at once after reopening', () => {
		const ok = createDeduper(1000);
		ok('A', 0);
		ok.close(0);
		ok.reopen(5000);
		expect(ok('B', 5000)).toBe(true);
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
		zxing.setOverrides.mockReset();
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
		// The purge also drops the overrides; they are set again, so nothing falls back to a CDN.
		expect(zxing.setOverrides).toHaveBeenCalledWith(opts.overrides);
		expect(zxing.setOverrides.mock.invocationCallOrder[0]).toBeGreaterThan(
			zxing.purge.mock.invocationCallOrder[0]
		);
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
		const [overrides] = zxing.setOverrides.mock.calls[0];
		expect(overrides.locateFile('zxing_reader.wasm', '/x/')).toMatch(/zxing_reader.*\.wasm/);
		expect(overrides.locateFile('zxing_reader.wasm', '/x/')).not.toMatch(/^https?:/);
		const second = await loadDetector();
		expect(second).not.toBe(first);
	});
});
