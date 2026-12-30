// Photos and receipts, listed with their contents' hash: a replaced photo keeps its name.
import { createHash } from 'node:crypto';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { FileArea } from '../../core/files';
import type { FileInfo, ReceivedRow } from '../../sync/types';

const dirOf = (area: FileArea) => join(process.env.DATA_DIR ?? './data', area);
const AREAS: readonly string[] = ['photos', 'receipts', 'replaced'] satisfies FileArea[];
export const isFileArea = (v: string): v is FileArea => AREAS.includes(v);
/** A plain file name: nothing that could lead out of its folder. */
export const isFileName = (v: string): boolean =>
	/^[\w-][\w.-]{0,199}$/.test(v) && !v.includes('..');

/** Hashes by where the file is, for as long as its size and time stay the same. */
const known = new Map<string, { size: number; at: number; sha256: string }>();

/** One file's size and hash; null when it isn't there. */
async function infoOf(area: FileArea, name: string): Promise<FileInfo | null> {
	const path = join(dirOf(area), name);
	try {
		const s = await stat(path);
		if (!s.isFile()) return null;
		let k = known.get(path);
		if (!k || k.size !== s.size || k.at !== s.mtimeMs) {
			const sha256 = createHash('sha256')
				.update(await readFile(path))
				.digest('hex');
			k = { size: s.size, at: s.mtimeMs, sha256 };
			known.set(path, k);
		}
		return { area, name, size: k.size, sha256: k.sha256 };
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
		throw e;
	}
}

/** Read one at a time: many photos at once wouldn't fit in a small server's memory. */
async function infos(files: { area: FileArea; name: string }[]): Promise<FileInfo[]> {
	const out: FileInfo[] = [];
	for (const f of files) {
		const info = isFileName(f.name) ? await infoOf(f.area, f.name) : null;
		if (info) out.push(info);
	}
	return out;
}

/** Every photo and receipt. */
export async function listFiles(): Promise<FileInfo[]> {
	const out: FileInfo[] = [];
	for (const area of ['photos', 'receipts'] as const) {
		const names = await readdir(dirOf(area)).catch(() => []);
		out.push(...(await infos(names.sort().map((name) => ({ area, name })))));
	}
	return out;
}

/** The files these rows name. */
export async function filesOf(rows: ReceivedRow[]): Promise<FileInfo[]> {
	return await infos(
		rows.flatMap(({ table, row }) => {
			const area = table === 'expenses' ? 'receipts' : 'photos';
			const name = table === 'expenses' ? row?.receiptFile : row?.photo;
			return typeof name === 'string' && name ? [{ area, name } as const] : [];
		})
	);
}

export async function readShared(area: FileArea, name: string): Promise<Uint8Array | null> {
	return await readFile(join(dirOf(area), name)).catch((e: NodeJS.ErrnoException) => {
		if (e.code === 'ENOENT') return null;
		throw e;
	});
}
