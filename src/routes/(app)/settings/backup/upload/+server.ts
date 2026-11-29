import { json } from '@sveltejs/kit';
import { rmSync } from 'node:fs';
import { RestoreError, validateBackup } from '../../../../../lib/server/backup/restore';
import {
	appendChunk,
	CHUNK_BYTES,
	cleanStaleUploads,
	UploadError
} from '../../../../../lib/server/backup/upload';
import type { RequestHandler } from './$types';

/** A non-negative integer written in digits, or null when missing or anything else. */
const whole = (v: string | null) => (v !== null && /^\d{1,9}$/.test(v) ? Number(v) : null);

const refuse = (message: string) => json({ message }, { status: 400 });

/** One chunk of a backup zip, as a raw body: ?id=&index=&total=. */
export const POST: RequestHandler = async ({ request, url }) => {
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
	if (!done.done || !done.path) return json({ done: false });

	try {
		validateBackup(done.path);
	} catch (e) {
		rmSync(done.path, { force: true });
		if (e instanceof RestoreError) return refuse(e.message);
		throw e;
	}
	return json({ done: true });
};
