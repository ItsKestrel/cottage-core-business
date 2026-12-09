import { ValidationError } from './errors';
import type { Files } from './files';
import { MAX_RECEIPT_BYTES, sniffReceipt } from './expenses/receipts';

const FILE_NAME = /^(recipe|product)-[0-9a-f-]{36}\.(jpg|png|webp|heic)$/;
const ID = /^[0-9a-f-]{36}$/;

export type PhotoOwner = 'recipe' | 'product';

/** Sniffs first, so a rejected file leaves nothing behind. Replaces any older photo of the same owner. */
export async function savePhoto(
	files: Files,
	owner: PhotoOwner,
	id: string,
	bytes: Uint8Array
): Promise<string> {
	if (!ID.test(id)) throw new ValidationError({ photo: 'Photo could not be saved' });
	let ext: string;
	try {
		ext = sniffReceipt(bytes).ext;
	} catch (e) {
		if (e instanceof ValidationError) throw new ValidationError({ photo: e.fields.receipt });
		throw e;
	}
	const file = `${owner}-${id}.${ext}`;
	await files.write('photos', file, bytes);
	for (const other of await files.list('photos')) {
		if (other !== file && other.startsWith(`${owner}-${id}.`)) await files.remove('photos', other);
	}
	return file;
}

export async function readPhoto(files: Files, file: string): Promise<Uint8Array | null> {
	if (!FILE_NAME.test(file)) return null;
	return await files.read('photos', file);
}

/** A photo is an attachment, not a record, so removing it deletes the file. */
export async function removePhoto(files: Files, file: string): Promise<void> {
	if (!FILE_NAME.test(file)) return;
	await files.remove('photos', file);
}

export async function photoResponse(files: Files, file: string | null): Promise<Response> {
	const bytes = file ? await readPhoto(files, file) : null;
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
