import {
	appendFileSync,
	mkdirSync,
	readdirSync,
	renameSync,
	rmSync,
	statSync,
	writeFileSync
} from 'node:fs';
import { join } from 'node:path';
import { backupsDir } from './state';

export const CHUNK_BYTES = 8 * 1024 * 1024;
const MAX_BYTES = 2 * 1024 * 1024 * 1024;
const STALE_MS = 60 * 60 * 1000;
const UPLOAD_ID = /^[0-9a-f]{16,64}$/;

/** Its message is shown to the owner as it is. */
export class UploadError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'UploadError';
	}
}

export function isUploadId(id: string): boolean {
	return UPLOAD_ID.test(id);
}

function tmpDir(): string {
	const dir = join(backupsDir(), '.tmp');
	mkdirSync(dir, { recursive: true });
	return dir;
}

const partPath = (id: string) => join(tmpDir(), `upload-${id}.part`);

/** The finished zip of an upload; the id is checked so it can never leave the folder. */
export function uploadPath(id: string): string {
	if (!isUploadId(id)) throw new UploadError('Unknown upload');
	return join(tmpDir(), `upload-${id}.zip`);
}

// The next chunk each unfinished upload expects; an upload is lost on restart and starts over.
const pending = new Map<string, { next: number; total: number; bytes: number }>();

/** Appends chunk `index` of `total`; chunks must come in order, starting at 0. */
export function appendChunk(
	uploadId: string,
	index: number,
	total: number,
	bytes: Uint8Array
): { done: boolean; path?: string } {
	if (!isUploadId(uploadId)) throw new UploadError('Unknown upload');
	if (!Number.isInteger(total) || total < 1 || !Number.isInteger(index) || index < 0)
		throw new UploadError('Bad chunk number');
	if (index >= total) throw new UploadError('Bad chunk number');
	if (bytes.length > CHUNK_BYTES) throw new UploadError('Chunk too large');

	const part = partPath(uploadId);
	if (index === 0) {
		writeFileSync(part, bytes);
		pending.set(uploadId, { next: 1, total, bytes: bytes.length });
	} else {
		const p = pending.get(uploadId);
		if (!p || p.total !== total || p.next !== index) throw new UploadError('Chunk out of order');
		if (p.bytes + bytes.length > MAX_BYTES) {
			pending.delete(uploadId);
			rmSync(part, { force: true });
			throw new UploadError('This file is too large to be a backup');
		}
		appendFileSync(part, bytes);
		p.next = index + 1;
		p.bytes += bytes.length;
	}
	if (index < total - 1) return { done: false };

	pending.delete(uploadId);
	const path = uploadPath(uploadId);
	renameSync(part, path);
	return { done: true, path };
}

/** Removes `.tmp/upload-*` files untouched for an hour, finished or not. */
export function cleanStaleUploads(now = Date.now()): void {
	const dir = tmpDir();
	let names: string[];
	try {
		names = readdirSync(dir);
	} catch {
		return;
	}
	for (const name of names) {
		if (!name.startsWith('upload-')) continue;
		const path = join(dir, name);
		try {
			if (now - statSync(path).mtimeMs <= STALE_MS) continue;
			rmSync(path, { force: true });
			const id = /^upload-([0-9a-f]+)\./.exec(name)?.[1];
			if (id) pending.delete(id);
		} catch {
			// removed meanwhile, or in use; tried again next time
		}
	}
}
