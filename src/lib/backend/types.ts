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
