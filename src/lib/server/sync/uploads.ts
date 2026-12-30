// Files sent ahead of the actions they belong to.
import {
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	statSync,
	writeFileSync
} from 'node:fs';
import { join } from 'node:path';
import { assertFileName } from '../../core/files';

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const KEEP_MS = 7 * 86_400_000;

const folder = () => join(process.env.DATA_DIR ?? './data', 'sync-uploads');
const prefixOf = (deviceId: string, actionId: string) => `${deviceId}.${actionId}.`;
function pathOf(deviceId: string, actionId: string, field: string): string {
	const name = prefixOf(deviceId, actionId) + field;
	assertFileName(name);
	return join(folder(), name);
}

/** Written whole or not at all, so a dropped connection never leaves half a photo. */
export function saveUpload(deviceId: string, actionId: string, field: string, bytes: Uint8Array) {
	const path = pathOf(deviceId, actionId, field);
	mkdirSync(folder(), { recursive: true });
	writeFileSync(`${path}.part`, bytes);
	renameSync(`${path}.part`, path);
}

export function readUpload(deviceId: string, actionId: string, field: string): Uint8Array | null {
	const path = pathOf(deviceId, actionId, field);
	return existsSync(path) ? new Uint8Array(readFileSync(path)) : null;
}

const names = () => (existsSync(folder()) ? readdirSync(folder()) : []);

export function removeUploads(deviceId: string, actionId: string): void {
	for (const name of names())
		if (name.startsWith(prefixOf(deviceId, actionId)))
			rmSync(join(folder(), name), { force: true });
}

/** Removes files whose action never came. */
export function cleanUploads(now: number): void {
	for (const name of names()) {
		const path = join(folder(), name);
		if (now - statSync(path).mtimeMs > KEEP_MS) rmSync(path, { force: true });
	}
}
