import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ValidationError } from './errors';
import { MAX_RECEIPT_BYTES, sniffReceipt } from './expenses/receipts';

const FILE_NAME = /^(recipe|product)-[0-9a-f-]{36}\.(jpg|png|webp|heic)$/;
const ID = /^[0-9a-f-]{36}$/;

export type PhotoOwner = 'recipe' | 'product';

export function photosDir(): string {
	return join(process.env.DATA_DIR ?? './data', 'photos');
}

/** Sniffs first, so a rejected file leaves nothing behind. Replaces any older photo of the same owner. */
export function savePhoto(owner: PhotoOwner, id: string, bytes: Uint8Array): string {
	if (!ID.test(id)) throw new ValidationError({ photo: 'Photo could not be saved' });
	let ext: string;
	try {
		ext = sniffReceipt(bytes).ext;
	} catch (e) {
		if (e instanceof ValidationError) throw new ValidationError({ photo: e.fields.receipt });
		throw e;
	}
	const dir = photosDir();
	mkdirSync(dir, { recursive: true });
	const file = `${owner}-${id}.${ext}`;
	writeFileSync(join(dir, file), bytes);
	for (const other of readdirSync(dir)) {
		if (other !== file && other.startsWith(`${owner}-${id}.`))
			rmSync(join(dir, other), { force: true });
	}
	return file;
}

export function readPhoto(file: string): Uint8Array | null {
	if (!FILE_NAME.test(file)) return null;
	const path = join(photosDir(), file);
	if (!existsSync(path)) return null;
	return new Uint8Array(readFileSync(path));
}

/** A photo is an attachment, not a record, so removing it deletes the file. */
export function removePhoto(file: string): void {
	if (!FILE_NAME.test(file)) return;
	rmSync(join(photosDir(), file), { force: true });
}

export function photoResponse(file: string | null): Response {
	const bytes = file ? readPhoto(file) : null;
	if (!bytes) return new Response('No photo', { status: 404 });
	const ext = file!.slice(file!.lastIndexOf('.') + 1);
	const mime = ext === 'jpg' ? 'image/jpeg' : `image/${ext}`;
	return new Response(bytes as BodyInit, {
		headers: {
			'Content-Type': mime,
			'Cache-Control': 'no-store',
			'X-Content-Type-Options': 'nosniff'
		}
	});
}

/** Reads the `photo` file field. Checks the size before reading, so an oversized file never fills memory. */
export async function readPhotoUpload(data: FormData): Promise<Uint8Array> {
	const file = data.get('photo');
	if (!(file instanceof File) || file.size === 0) {
		throw new ValidationError({ photo: 'Choose a photo (JPEG, PNG, WebP or HEIC)' });
	}
	if (file.size > MAX_RECEIPT_BYTES)
		throw new ValidationError({ photo: 'Photo must be 10 MB or less' });
	return new Uint8Array(await file.arrayBuffer());
}
