/** `replaced` keeps the pictures edits replaced, for a while; it is in no backup. */
export type FileArea = 'photos' | 'receipts' | 'replaced';

// Binary file storage (photos, receipts). Names are plain file names, never paths.
export interface Files {
	read(area: FileArea, name: string): Promise<Uint8Array | null>;
	write(area: FileArea, name: string, bytes: Uint8Array): Promise<void>;
	remove(area: FileArea, name: string): Promise<void>; // missing file is not an error
	list(area: FileArea): Promise<string[]>;
}

// Shared by every implementation so a name can never climb out of its area.
export function assertFileName(name: string): void {
	if (!name || name.includes('/') || name.includes('\\') || name.includes('..')) {
		throw new Error('bad file name');
	}
}
