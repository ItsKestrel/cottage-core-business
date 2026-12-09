import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { assertFileName, type Files } from '../core/files';

// Synchronous fs inside async methods: no real I/O wait happens while a database transaction is open.
export function serverFiles(dataDir: string = process.env.DATA_DIR ?? './data'): Files {
	return {
		async read(area, name) {
			assertFileName(name);
			const path = join(dataDir, area, name);
			if (!existsSync(path)) return null;
			return new Uint8Array(readFileSync(path));
		},
		async write(area, name, bytes) {
			assertFileName(name);
			mkdirSync(join(dataDir, area), { recursive: true });
			writeFileSync(join(dataDir, area, name), bytes);
		},
		async remove(area, name) {
			assertFileName(name);
			rmSync(join(dataDir, area, name), { force: true });
		},
		async list(area) {
			const folder = join(dataDir, area);
			return existsSync(folder) ? readdirSync(folder) : [];
		}
	};
}

// Where the server keeps each area, for backups that read and restore the folders directly.
export function photosDir(): string {
	return join(process.env.DATA_DIR ?? './data', 'photos');
}

export function receiptsDir(): string {
	return join(process.env.DATA_DIR ?? './data', 'receipts');
}
