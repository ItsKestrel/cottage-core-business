import {
	MAX_RECEIPT_BYTES,
	copyReceipt,
	readReceipt,
	sniffReceipt,
	writeReceipt
} from '../../src/lib/core/expenses/receipts';
import { ValidationError } from '../../src/lib/core/errors';
import { memoryFiles } from './helpers/memory-files';

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
const WEBP = new Uint8Array([...ascii('RIFF'), 0, 0, 0, 0, ...ascii('WEBP')]);
const heic = (brand: string) =>
	new Uint8Array([0, 0, 0, 24, ...ascii('ftyp'), ...ascii(brand), 0, 0, 0, 0]);
const ID = '123e4567-e89b-12d3-a456-426614174000';

async function rejection(fn: () => unknown): Promise<Record<string, string>> {
	try {
		await fn();
	} catch (e) {
		expect(e).toBeInstanceOf(ValidationError);
		return (e as ValidationError).fields;
	}
	throw new Error('expected a ValidationError');
}

describe('sniffReceipt', () => {
	it('recognizes each supported format', () => {
		expect(sniffReceipt(JPEG)).toEqual({ mime: 'image/jpeg', ext: 'jpg' });
		expect(sniffReceipt(PNG)).toEqual({ mime: 'image/png', ext: 'png' });
		expect(sniffReceipt(WEBP)).toEqual({ mime: 'image/webp', ext: 'webp' });
		for (const brand of ['heic', 'heix', 'mif1', 'heif']) {
			expect(sniffReceipt(heic(brand))).toEqual({ mime: 'image/heic', ext: 'heic' });
		}
	});
	it('rejects text and empty files', async () => {
		const msg = 'Choose a photo (JPEG, PNG, WebP or HEIC)';
		expect((await rejection(() => sniffReceipt(new TextEncoder().encode('hello')))).receipt).toBe(
			msg
		);
		expect((await rejection(() => sniffReceipt(new Uint8Array()))).receipt).toBe(msg);
		expect((await rejection(() => sniffReceipt(heic('avif')))).receipt).toBe(msg);
	});
	it('rejects files over 10 MB', async () => {
		const big = new Uint8Array(MAX_RECEIPT_BYTES + 1);
		big.set(JPEG);
		expect((await rejection(() => sniffReceipt(big))).receipt).toBe('Photo must be 10 MB or less');
	});
});

describe('writeReceipt / readReceipt', () => {
	it('round-trips the bytes', async () => {
		const files = memoryFiles();
		const { file, mime } = await writeReceipt(files, ID, JPEG);
		expect(file).toBe(`${ID}.jpg`);
		expect(mime).toBe('image/jpeg');
		expect(Array.from((await readReceipt(files, file))!)).toEqual(Array.from(JPEG));
	});
	it('writes nothing for an invalid file', async () => {
		const files = memoryFiles();
		await rejection(() => writeReceipt(files, ID, new Uint8Array([1, 2, 3])));
		expect(await readReceipt(files, `${ID}.jpg`)).toBeNull();
	});
	it('refuses unsafe or missing names', async () => {
		const files = memoryFiles();
		expect(await readReceipt(files, '../app.db')).toBeNull();
		expect(await readReceipt(files, `${ID}.jpg`)).toBeNull();
	});
});

describe('copyReceipt', () => {
	const TO = '00000000-0000-4000-8000-000000000001';

	it('copies a stored photo under the new expense id, keeping its type', async () => {
		const files = memoryFiles();
		const { file } = await writeReceipt(files, ID, PNG);
		expect(await copyReceipt(files, file, TO)).toBe(`${TO}.png`);
		expect(Array.from((await readReceipt(files, `${TO}.png`))!)).toEqual(Array.from(PNG));
		expect(Array.from((await readReceipt(files, file))!)).toEqual(Array.from(PNG));
	});

	it('refuses unsafe or missing names', async () => {
		const files = memoryFiles();
		expect(await copyReceipt(files, '../app.db', TO)).toBeNull();
		expect(await copyReceipt(files, `${ID}.jpg`, TO)).toBeNull();
		await writeReceipt(files, ID, JPEG);
		expect(await copyReceipt(files, `${ID}.jpg`, '../evil')).toBeNull();
	});
});
