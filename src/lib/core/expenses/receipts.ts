import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ValidationError } from '../errors';

export const MAX_RECEIPT_BYTES = 10 * 1024 * 1024;

const FILE_NAME = /^[0-9a-f-]{36}\.(jpg|png|webp|heic)$/;
const HEIC_BRANDS = ['heic', 'heix', 'mif1', 'heif'];

export function receiptsDir(): string {
	return join(process.env.DATA_DIR ?? './data', 'receipts');
}

function asciiAt(bytes: Uint8Array, offset: number, length: number): string {
	return String.fromCharCode(...bytes.subarray(offset, offset + length));
}

export function sniffReceipt(bytes: Uint8Array): { mime: string; ext: string } {
	if (bytes.length > MAX_RECEIPT_BYTES) {
		throw new ValidationError({ receipt: 'Photo must be 10 MB or less' });
	}
	if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
		return { mime: 'image/jpeg', ext: 'jpg' };
	}
	const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
	if (bytes.length >= 8 && png.every((b, i) => bytes[i] === b)) {
		return { mime: 'image/png', ext: 'png' };
	}
	if (bytes.length >= 12 && asciiAt(bytes, 0, 4) === 'RIFF' && asciiAt(bytes, 8, 4) === 'WEBP') {
		return { mime: 'image/webp', ext: 'webp' };
	}
	if (
		bytes.length >= 12 &&
		asciiAt(bytes, 4, 4) === 'ftyp' &&
		HEIC_BRANDS.includes(asciiAt(bytes, 8, 4))
	) {
		return { mime: 'image/heic', ext: 'heic' };
	}
	throw new ValidationError({ receipt: 'Choose a photo (JPEG, PNG, WebP or HEIC)' });
}

/** Validates before touching the disk, so a rejected photo leaves nothing behind. */
export function writeReceipt(
	dir: string,
	expenseId: string,
	bytes: Uint8Array
): { file: string; mime: string } {
	const { mime, ext } = sniffReceipt(bytes);
	mkdirSync(dir, { recursive: true });
	const file = `${expenseId}.${ext}`;
	writeFileSync(join(dir, file), bytes);
	return { file, mime };
}

export function readReceipt(dir: string, file: string): Uint8Array | null {
	if (!FILE_NAME.test(file)) return null;
	const path = join(dir, file);
	if (!existsSync(path)) return null;
	return new Uint8Array(readFileSync(path));
}

/** Copies a stored photo to `<toExpenseId>.<same ext>`; null when either name is unsafe or the photo is missing. */
export function copyReceipt(dir: string, fromFile: string, toExpenseId: string): string | null {
	const match = FILE_NAME.exec(fromFile);
	if (!match) return null;
	const file = `${toExpenseId}.${match[1]}`;
	if (!FILE_NAME.test(file)) return null;
	const from = join(dir, fromFile);
	if (!existsSync(from)) return null;
	copyFileSync(from, join(dir, file));
	return file;
}
