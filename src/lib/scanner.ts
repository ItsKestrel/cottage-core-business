import type { BarcodeFormat } from './barcodes';
// Served by the app itself (Vite `?url`), so decoding never reaches a CDN.
import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';

export const SCAN_FORMATS: BarcodeFormat[] = ['ean_13', 'ean_8', 'upc_a', 'upc_e'];

export const NO_CAMERA_HTTPS =
	"The camera needs the app's https:// address - type the barcode instead.";

/**
 * Accepts a code once while it stays in view. A different code is accepted at once; the same
 * code only after it has gone unseen for more than `gapMs`. Every call updates the last-seen time.
 */
export function createDeduper(gapMs = 1000): (code: string, now: number) => boolean {
	let last: string | null = null;
	let lastSeen = -Infinity;
	return (code, now) => {
		const accept = code !== last || now - lastSeen > gapMs;
		last = code;
		lastSeen = now;
		return accept;
	};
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
	const { BarcodeDetector, prepareZXingModule } = await import('barcode-detector/ponyfill');
	prepareZXingModule({
		overrides: {
			locateFile: (path: string, prefix: string) =>
				path.endsWith('.wasm') ? wasmUrl : prefix + path
		}
	});
	return new BarcodeDetector({ formats: SCAN_FORMATS });
}

/** The native detector when it reads EAN-13, otherwise the self-hosted zxing ponyfill. Browser only. */
export function loadDetector(): Promise<Detector> {
	detectorPromise ??= makeDetector().catch((e) => {
		detectorPromise = null;
		throw e;
	});
	return detectorPromise;
}
