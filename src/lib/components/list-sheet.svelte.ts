import { applyAction, type SubmitFunction } from '$app/forms';
import { goto, invalidateAll } from '$app/navigation';
import { page } from '$app/state';
import { onMount } from 'svelte';

/** A failed list action: fail(400, { action, id, fields, values }). */
export type Failure = {
	action: string;
	id: string | null;
	fields: Record<string, string>;
	values: Record<string, string>;
};

export type ListItem = { id: string; name: string; detail: string };

/**
 * The open/closed state of a settings list page's sheet. Create it while the page component
 * initialises; it opens from ?item= / ?add=1, or from a failed post made without JavaScript.
 */
type Options<T> = {
	/** The add form's action name, e.g. "addPayment". */
	addAction: string;
	items: () => T[];
	selected: string | null;
	adding: boolean;
	form: unknown;
};

export function createListSheet<T extends ListItem>(opts: Options<T>) {
	return new ListSheetState(opts);
}

class ListSheetState<T extends ListItem> {
	hydrated = $state(false);
	/** The last failed post; it shows in the open sheet (or by its archived row) until the sheet closes. */
	err = $state.raw<Failure | null>(null);
	openId = $state<string | null>(null);
	adding = $state(false);
	/** One post at a time: every button is disabled while one is in flight. */
	posting = $state(false);

	#items: () => T[] = () => [];
	current = $derived(this.#items().find((i) => i.id === this.openId) ?? null);
	index = $derived(this.#items().findIndex((i) => i.id === this.openId));
	open = $derived(this.adding || !!this.current);

	constructor(opts: Options<T>) {
		this.#items = opts.items;
		const form = opts.form;
		const err = form && typeof form === 'object' && 'fields' in form ? (form as Failure) : null;
		this.err = err;
		this.openId =
			opts.selected ??
			(err && err.action !== opts.addAction && opts.items().some((i) => i.id === err.id)
				? err.id
				: null);
		this.adding = opts.adding || err?.action === opts.addAction;
		onMount(() => {
			this.hydrated = true;
		});
	}

	/** Closes the sheet and drops ?item= / ?add=1 so a refresh doesn't reopen it. */
	close = () => {
		this.openId = null;
		this.adding = false;
		this.err = null;
		// navigation errors surface through SvelteKit's own handling; nothing to wait for here
		if (page.url.search) void goto(page.url.pathname, { replace: true, reset: false });
	};

	/** A plain click opens the sheet in place (null = the add sheet); modified clicks keep the link. */
	pick = (e: MouseEvent, id: string | null) => {
		if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
		e.preventDefault();
		this.err = null;
		this.openId = id;
		this.adding = id === null;
	};

	/**
	 * Success closes the sheet and reloads; a failure keeps it open with the message. A move
	 * (Move up / Move down) keeps the sheet open so the item's new place shows.
	 */
	submit: SubmitFunction = ({ action }) => {
		this.posting = true;
		const move = action.search.startsWith('?/move');
		return async ({ result }) => {
			try {
				if (result.type === 'failure') this.err = result.data as Failure;
				else if (result.type === 'success' && move) {
					this.err = null;
					await invalidateAll();
				} else if (result.type === 'success') {
					this.openId = null;
					this.adding = false;
					this.err = null;
					if (page.url.search)
						await goto(page.url.pathname, { replace: true, reset: false, refreshAll: true });
					else await invalidateAll();
				} else await applyAction(result);
			} finally {
				this.posting = false;
			}
		};
	};

	/** The message for a field of a failed action, on the open item (or the given id; null = add). */
	errorFor = (action: string, field: string, id: string | null = this.openId) =>
		this.err?.action === action && (this.err.id ?? null) === id
			? this.err.fields[field]
			: undefined;

	/** What was typed into a failed form, to put back. */
	typed = (action: string) => (this.err?.action === action ? this.err.values : undefined);
}

export type { ListSheetState };
