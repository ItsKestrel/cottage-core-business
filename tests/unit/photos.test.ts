import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { MAX_RECEIPT_BYTES } from '../../src/lib/core/expenses/receipts';
import { ValidationError } from '../../src/lib/core/errors';
import type { Files } from '../../src/lib/core/files';
import { readPhotoUpload, readPhoto, removePhoto, savePhoto } from '../../src/lib/core/photos';
import { photosDir } from '../../src/lib/server/files';
import { memoryFiles } from './helpers/memory-files';

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const ID = '123e4567-e89b-12d3-a456-426614174000';

let files: Files;

beforeEach(() => {
	process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'photos-'));
	files = memoryFiles();
});

describe('photos', () => {
	it('lives under DATA_DIR/photos on the server', () => {
		expect(photosDir()).toBe(join(process.env.DATA_DIR!, 'photos'));
	});

	it('saves a JPEG as recipe-<id>.jpg and reads it back', async () => {
		expect(await savePhoto(files, 'recipe', ID, JPEG)).toBe(`recipe-${ID}.jpg`);
		expect(await files.list('photos')).toEqual([`recipe-${ID}.jpg`]);
		expect(await readPhoto(files, `recipe-${ID}.jpg`)).toEqual(JPEG);
	});

	it('removes the older file when a PNG replaces a JPEG', async () => {
		await savePhoto(files, 'recipe', ID, JPEG);
		expect(await savePhoto(files, 'recipe', ID, PNG)).toBe(`recipe-${ID}.png`);
		expect(await files.list('photos')).toEqual([`recipe-${ID}.png`]);
	});

	it('keeps products and recipes apart', async () => {
		await savePhoto(files, 'recipe', ID, JPEG);
		await savePhoto(files, 'product', ID, JPEG);
		expect((await files.list('photos')).sort()).toEqual([`product-${ID}.jpg`, `recipe-${ID}.jpg`]);
	});

	it('refuses non-image bytes with the receipt copy and writes nothing', async () => {
		const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0, 0, 0, 0, 0, 0, 0]);
		try {
			await savePhoto(files, 'recipe', ID, pdf);
			expect.unreachable();
		} catch (e) {
			expect(e).toBeInstanceOf(ValidationError);
			expect((e as ValidationError).fields).toEqual({
				photo: 'Choose a photo (JPEG, PNG, WebP or HEIC)'
			});
		}
		expect(await files.list('photos')).toEqual([]);
	});

	it('removePhoto deletes the file and ignores unsafe names', async () => {
		const file = await savePhoto(files, 'product', ID, JPEG);
		await removePhoto(files, file);
		expect(await readPhoto(files, file)).toBeNull();
		await removePhoto(files, '../x.jpg');
	});

	it('does not read unsafe names', async () => {
		expect(await readPhoto(files, '../secret.jpg')).toBeNull();
	});

	describe('readPhotoUpload', () => {
		const form = (file?: File) => {
			const f = new FormData();
			if (file) f.set('photo', file);
			return f;
		};
		const photoError = async (f: FormData) => {
			try {
				await readPhotoUpload(f);
				return null;
			} catch (e) {
				return (e as ValidationError).fields;
			}
		};

		it('reads a normal file', async () => {
			const bytes = await readPhotoUpload(form(new File([JPEG], 'a.jpg')));
			expect(bytes).toEqual(JPEG);
		});

		it('refuses a file over 10 MB before reading it', async () => {
			const big = new File([new Uint8Array(MAX_RECEIPT_BYTES + 1)], 'big.jpg');
			expect(await photoError(form(big))).toEqual({ photo: 'Photo must be 10 MB or less' });
		});

		it('refuses an empty or missing file with the choose-a-photo copy', async () => {
			const choose = { photo: 'Choose a photo (JPEG, PNG, WebP or HEIC)' };
			expect(await photoError(form(new File([], 'empty.jpg')))).toEqual(choose);
			expect(await photoError(form())).toEqual(choose);
		});
	});
});
