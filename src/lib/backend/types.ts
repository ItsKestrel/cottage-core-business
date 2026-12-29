import type { ActionFailure } from '@sveltejs/kit';
import type { CoreDb } from '../core/db/types';
import type { Files } from '../core/files';
import type { User } from '../core/users';

/** A short-lived note for the next page that asks for it, such as a save's warnings for its toast. */
export type Flash = {
	/** `path` is the part of the app the note is for, e.g. `/package`: only pages under it take it. */
	set(name: string, value: string, path: string): void;
	/**
	 * The note, once: it's deleted as it's read. Undefined when there is none, or when it was set
	 * for another part of the app (that one is left for its own page).
	 */
	take(name: string): string | undefined;
};

/** The session's Selling mode: entered by opening /sell, left only with the PIN. */
export type SellingSession = { readonly active: boolean; enter(): Promise<void> };

/**
 * What only the web server knows: its backup folder, the devices signed in, the preferences
 * a device keeps (the recipe editor's view) and the device's session (its PIN). A host without a
 * backup folder or sessions answers with nothing to warn about.
 */
export type Host = {
	/** Plain-language warnings for Home's Backups card; empty when backups are healthy. */
	backupWarnings(timezone: string): string[];
	/** The last backup's outcome, or null when the state can't be read. */
	backupStatus(timezone: string): { state: 'ok' | 'failed' | 'never'; text: string } | null;
	/** One person uses this device: no other users, passwords or signed-in devices to manage. */
	readonly singleUser: boolean;
	/** How many devices are signed in. */
	signedInDevices(): number;
	/** A preference this device remembers, by name; undefined when it has none. */
	devicePref(name: string): string | undefined;
	/**
	 * Checks the PIN of this device's session, toward the same 5-attempt limit as unlocking. The
	 * last wrong try ends the session here and answers `signed_out`.
	 */
	checkPin(pin: string): Promise<'ok' | 'wrong' | 'signed_out'>;
	/** How many PIN tries this device's session has left. */
	pinTriesLeft(): number;
};

/** What a page's backend load or action gets, wherever it runs. */
export type BackendEvent = {
	db: CoreDb;
	files: Files;
	/** The page's URL (for an action, the form's action URL). */
	url: URL;
	params: Record<string, string>;
	routeId: string;
	user: User | null;
	/** True for a client-side navigation, false when the page is opened directly. */
	isDataRequest: boolean;
	flash: Flash;
	selling: SellingSession;
	host: Host;
};

export type BackendLoad = (e: BackendEvent) => unknown | Promise<unknown>;
export type BackendAction = (
	e: BackendEvent & { formData: FormData }
) => unknown | Promise<unknown>;
export type BackendActions = Record<string, BackendAction>;

/** The page's `data`, from its backend load. */
export type LoadDataOf<L extends BackendLoad> = Exclude<Awaited<ReturnType<L>>, void>;

type Unfail<T> = T extends ActionFailure<infer D> ? D : T;

/** The page's `form`: what any of its actions returned (a fail()'s data unwrapped), or nothing yet. */
export type ActionDataOf<A extends BackendActions> =
	{ [K in keyof A]: Unfail<Exclude<Awaited<ReturnType<A[K]>>, void>> }[keyof A] | undefined;
