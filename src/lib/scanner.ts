import type { BarcodeFormat } from './barcodes';
// Served by the app itself (Vite `?url`), so decoding never reaches a CDN.
import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';

export const SCAN_FORMATS: BarcodeFormat[] = ['ean_13', 'ean_8', 'upc_a', 'upc_e'];

export const NO_CAMERA_HTTPS =
	"The camera needs the app's https:// address - type the barcode instead.";

export type Deduper = ((code: string, now: number) => boolean) & {
	/** The camera turned off. Codes in view now stay in view for the next session. */
	close(now: number): void;
	/** The camera is reading again: codes in view at close count as just seen. */
	reopen(now: number): void;
};

/**
 * Accepts a code once while it stays in view: a code is accepted only if that same code has not
 * been seen in the last `gapMs`. Every call updates that code's last-seen time, so two codes in
 * view at once are each accepted once, not every frame. Kept across camera sessions, so a code
 * still in view when the camera reopens is not counted again until it leaves the view.
 */
export function createDeduper(gapMs = 1000): Deduper {
	const lastSeen = new Map<string, number>();
	let closedAt: number | null = null;
	const accept = (code: string, now: number) => {
		const prev = lastSeen.get(code);
		lastSeen.set(code, now);
		return prev === undefined || now - prev > gapMs;
	};
	return Object.assign(accept, {
		close(now: number) {
			closedAt ??= now;
		},
		reopen(now: number) {
			if (closedAt === null) return;
			for (const [code, seen] of lastSeen) {
				if (closedAt - seen <= gapMs) lastSeen.set(code, now);
				else lastSeen.delete(code);
			}
			closedAt = null;
		}
	});
}

export function cameraErrorMessage(e: unknown): string {
	const name = e && typeof e === 'object' && 'name' in e ? String(e.name) : '';
	if (name === 'NotAllowedError')
		return 'Camera permission was denied. Allow it in your browser settings, or type the barcode.';
	if (name === 'NotFoundError' || name === 'OverconstrainedError')
		return 'No camera found - type the barcode instead.';
	return "The camera didn't start - type the barcode instead.";
}

export type Detected = { rawValue: string; format: string };
export type Detector = { detect(source: HTMLVideoElement | ImageBitmap): Promise<Detected[]> };

type DetectorClass = {
	new (options: { formats: string[] }): Detector;
	getSupportedFormats(): Promise<readonly string[]>;
};

let detectorPromise: Promise<Detector> | null = null;

async function makeDetector(): Promise<Detector> {
	const Native = (globalThis as { BarcodeDetector?: DetectorClass }).BarcodeDetector;
	if (Native) {
		try {
			const supported = await Native.getSupportedFormats();
			if (supported.includes('ean_13'))
				return new Native({ formats: SCAN_FORMATS.filter((f) => supported.includes(f)) });
		} catch {
			// Fall through to the ponyfill.
		}
	}
	const { BarcodeDetector, prepareZXingModule, purgeZXingModule, setZXingModuleOverrides } =
		await import('barcode-detector/ponyfill');
	// A purge also forgets the overrides, and the default fetches the wasm from a CDN. So every
	// purge sets them again.
	const purge = () => {
		purgeZXingModule();
		setZXingModuleOverrides(ZXING_OVERRIDES);
	};
	// Load the wasm now, so a failed fetch or instantiate rejects here. The ponyfill's own
	// constructor swallows that rejection and every later detect() would fail instead.
	try {
		await prepareZXingModule({ overrides: ZXING_OVERRIDES, fireImmediately: true });
	} catch (e) {
		purge();
		throw e;
	}
	const ponyfill = new BarcodeDetector({ formats: SCAN_FORMATS });
	const detector: Detector = {
		async detect(source) {
			try {
				return await ponyfill.detect(source);
			} catch (e) {
				// "Barcode detection service unavailable": drop the broken module so the next
				// open of the camera loads it again.
				if (e instanceof DOMException && e.name === 'NotSupportedError') {
					purge();
					const cached = await detectorPromise?.catch(() => null);
					if (cached === detector) detectorPromise = null;
				}
				throw e;
			}
		}
	};
	return detector;
}

// One object, so the ponyfill's shallow equality check reuses the module it already loaded.
const ZXING_OVERRIDES = {
	locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? wasmUrl : prefix + path)
};

/** The native detector when it reads EAN-13, otherwise the self-hosted zxing ponyfill. Browser only. */
export function loadDetector(): Promise<Detector> {
	detectorPromise ??= makeDetector().catch((e) => {
		detectorPromise = null;
		throw e;
	});
	return detectorPromise;
}
