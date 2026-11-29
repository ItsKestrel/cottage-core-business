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
};

const EMPTY: Omit<BackupState, 'installId'> = {
	lastSuccessAt: null,
	lastSuccessName: null,
	lastFailureAt: null,
	lastFailure: null,
	copyOk: null,
	copyError: null,
	beforeUpdateFailure: null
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

/** The saved state; the first read creates the install ID (32 hex chars; names use the first 8). */
export function readState(): BackupState {
	let saved: Partial<BackupState> = {};
	try {
		saved = JSON.parse(readFileSync(stateFile(), 'utf8')) as Partial<BackupState>;
	} catch {
		// missing or unreadable: start fresh
	}
	if (typeof saved.installId === 'string' && INSTALL_ID.test(saved.installId)) {
		return { ...EMPTY, ...saved, installId: saved.installId };
	}
	const state: BackupState = {
		...EMPTY,
		...saved,
		installId: randomUUID().replace(/-/g, '')
	};
	save(state);
	return state;
}

export function writeState(patch: Partial<BackupState>): BackupState {
	const state = { ...readState(), ...patch };
	save(state);
	return state;
}
