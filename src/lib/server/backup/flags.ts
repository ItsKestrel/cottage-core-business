// Shared by create.ts and restore.ts, so neither imports the other.
let restoring = false;

/** True while a restore has the database closed or is swapping files. */
export function isRestoring(): boolean {
	return restoring;
}

export function setRestoring(value: boolean): void {
	restoring = value;
}
