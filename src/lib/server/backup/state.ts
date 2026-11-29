import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export type BackupState = {
	installId: string;
	lastSuccessAt: number | null;
	lastSuccessName: string | null;
	lastFailureAt: number | null;
	lastFailure: string | null;
	copyOk: boolean | null;
	copyError: string | null;
	beforeUpdateFailure: string | null;
	/**
	 * The resolved NAS folder whose sentinel file was written. While BACKUP_COPY_DIR still points
	 * there, a missing sentinel means the share isn't mounted; a different folder starts over.
	 */
	copySentinelDir: string | null;
};

const EMPTY: Omit<BackupState, 'installId'> = {
	lastSuccessAt: null,
	lastSuccessName: null,
	lastFailureAt: null,
	lastFailure: null,
	copyOk: null,
	copyError: null,
	beforeUpdateFailure: null,
	copySentinelDir: null
};

const INSTALL_ID = /^[0-9a-f]{32}$/;

/** DATA_DIR/backups, created on demand. */
export function backupsDir(): string {
	const dir = join(process.env.DATA_DIR ?? './data', 'backups');
	mkdirSync(dir, { recursive: true });
	return dir;
}

export function copyDir(): string | null {
	return process.env.BACKUP_COPY_DIR || null;
}

const stateFile = () => join(backupsDir(), 'state.json');

function save(state: BackupState): void {
	const file = stateFile();
	writeFileSync(`${file}.tmp`, JSON.stringify(state, null, '\t'));
	renameSync(`${file}.tmp`, file);
}

export const STATE_UNREADABLE = 'Backup state file is unreadable';

/** Thrown when state.json exists but can't be read; it is never replaced, so the install ID stays. */
export class BackupStateError extends Error {
	constructor(detail: string) {
		super(`${STATE_UNREADABLE}: ${detail}`);
		this.name = 'BackupStateError';
	}
}

/**
 * The saved state; the first read (no state file yet) creates the install ID (32 hex chars; names
 * use the first 8). A state file that exists but can't be read or parsed throws BackupStateError.
 */
export function readState(): BackupState {
	const file = stateFile();
	let text: string;
	try {
		text = readFileSync(file, 'utf8');
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code !== 'ENOENT')
			throw new BackupStateError((e as Error).message);
		const state: BackupState = { ...EMPTY, installId: randomUUID().replace(/-/g, '') };
		save(state);
		return state;
	}
	let saved: Partial<BackupState>;
	try {
		saved = JSON.parse(text) as Partial<BackupState>;
	} catch {
		throw new BackupStateError(`${file} is not valid JSON`);
	}
	if (!saved || typeof saved.installId !== 'string' || !INSTALL_ID.test(saved.installId))
		throw new BackupStateError(`${file} has no install ID`);
	return { ...EMPTY, ...saved, installId: saved.installId };
}

export function writeState(patch: Partial<BackupState>): BackupState {
	const state = { ...readState(), ...patch };
	save(state);
	return state;
}
