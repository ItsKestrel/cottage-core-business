// Writes a fake camera stream for Chromium's --use-file-for-fake-video-capture: a 640 x 480
// Y4M video whose frames show one EAN-13 barcode, black on white.
import { writeFileSync } from 'node:fs';

const W = 640;
const H = 480;
const MODULE_PX = 4;
const BAR_HEIGHT = 300;

const L = ['0001101', '0011001', '0010011', '0111101', '0100011'];
L.push('0110001', '0101111', '0111011', '0110111', '0001011');
const R = L.map((p) => [...p].map((b) => (b === '0' ? '1' : '0')).join(''));
const G = R.map((p) => [...p].reverse().join(''));
const PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG'];
PARITY.push('LGGLLG', 'LGGGLL', 'LGLGLL', 'LGLGGL', 'LGGLGL');

/**
 * The 95 modules ('1' = bar) of an EAN-13 code.
 * @param {string} digits
 */
export function ean13Modules(digits) {
	if (!/^\d{13}$/.test(digits)) throw new Error('EAN-13 needs 13 digits');
	const d = [...digits].map(Number);
	const parity = PARITY[d[0]];
	let bits = '101';
	for (let i = 0; i < 6; i++) bits += (parity[i] === 'L' ? L : G)[d[i + 1]];
	bits += '01010';
	for (let i = 7; i < 13; i++) bits += R[d[i]];
	return bits + '101';
}

/**
 * @param {string} file
 * @param {string} [digits]
 */
export function makeBarcodeVideo(file, digits = '4006381333931') {
	const bits = ean13Modules(digits);
	const left = Math.floor((W - bits.length * MODULE_PX) / 2);
	const top = Math.floor((H - BAR_HEIGHT) / 2);
	// The quiet zone each side must be at least 11 modules.
	if (left < 11 * MODULE_PX) throw new Error('No room for the quiet zone');

	const row = Buffer.alloc(W, 255);
	for (let m = 0; m < bits.length; m++)
		if (bits[m] === '1') row.fill(0, left + m * MODULE_PX, left + (m + 1) * MODULE_PX);
	const luma = Buffer.alloc(W * H, 255);
	for (let y = top; y < top + BAR_HEIGHT; y++) row.copy(luma, y * W);
	const chroma = Buffer.alloc((W / 2) * (H / 2) * 2, 128);
	const frame = Buffer.concat([Buffer.from('FRAME\n'), luma, chroma]);

	const header = Buffer.from(`YUV4MPEG2 W${W} H${H} F10:1 Ip A1:1 C420jpeg\n`);
	writeFileSync(file, Buffer.concat([header, frame, frame]));
}
