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
import { RestoreError, validateBackup } from './restore';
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
		dropOtherParts(uploadId);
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

/**
 * A new upload replaces any unfinished one: one restore runs at a time, and this bounds what the
 * first-run page (reachable without signing in) can leave on disk.
 */
function dropOtherParts(uploadId: string): void {
	const dir = tmpDir();
	for (const name of readdirSync(dir)) {
		const id = /^upload-([0-9a-f]+)\.part$/.exec(name)?.[1];
		if (!id || id === uploadId) continue;
		try {
			rmSync(join(dir, name), { force: true });
			pending.delete(id);
		} catch {
			// in use; the hourly sweep gets it
		}
	}
}

/**
 * Removes `.tmp` entries untouched for an hour: uploads (finished or not) always, and with `all`
 * every other leftover too (snapshots, validation copies, `.part` files of a cut-short backup).
 */
export function cleanStaleTemp(now = Date.now(), opts: { all: boolean } = { all: false }): void {
	const dir = tmpDir();
	let names: string[];
	try {
		names = readdirSync(dir);
	} catch {
		return;
	}
	for (const name of names) {
		if (!opts.all && !name.startsWith('upload-')) continue;
		const path = join(dir, name);
		try {
			if (now - statSync(path).mtimeMs <= STALE_MS) continue;
			rmSync(path, { recursive: true, force: true });
			const id = /^upload-([0-9a-f]+)\./.exec(name)?.[1];
			if (id) pending.delete(id);
		} catch {
			// removed meanwhile, or in use; tried again next time
		}
	}
}

/** Removes `.tmp/upload-*` files untouched for an hour, finished or not. */
export function cleanStaleUploads(now = Date.now()): void {
	cleanStaleTemp(now, { all: false });
}

/** A non-negative integer written in digits, or null when missing or anything else. */
const whole = (v: string | null) => (v !== null && /^\d{1,9}$/.test(v) ? Number(v) : null);

const reply = (body: object, status = 200) =>
	new Response(JSON.stringify(body), {
		status,
		headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }
	});

/** One chunk of a backup zip, as a raw body: ?id=&index=&total=; the last one is validated. */
export async function receiveChunk(request: Request, url: URL): Promise<Response> {
	const refuse = (message: string) => reply({ message }, 400);
	const id = url.searchParams.get('id') ?? '';
	const index = whole(url.searchParams.get('index'));
	const total = whole(url.searchParams.get('total'));
	if (index === null || total === null) return refuse('Bad chunk number');
	if (Number(request.headers.get('content-length') ?? 0) > CHUNK_BYTES)
		return refuse('Chunk too large');
	const bytes = new Uint8Array(await request.arrayBuffer());

	if (index === 0) cleanStaleUploads();
	let done: { done: boolean; path?: string };
	try {
		done = appendChunk(id, index, total, bytes);
	} catch (e) {
		if (e instanceof UploadError) return refuse(e.message);
		throw e;
	}
	if (!done.done || !done.path) return reply({ done: false });

	try {
		validateBackup(done.path);
	} catch (e) {
		rmSync(done.path, { force: true });
		if (e instanceof RestoreError) return refuse(e.message);
		throw e;
	}
	return reply({ done: true });
}
