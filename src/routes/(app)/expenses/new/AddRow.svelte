<script lang="ts" module>
	export type AddPick =
		{ kind: 'stock' | 'resale'; id: string; name: string } | { kind: 'new'; name: string };
</script>

<script lang="ts">
	import { BAD_BARCODE } from '../../../../lib/barcodes';
	import { addMatches, barcodeInQuery } from './lines';

	type Props = {
		items: { id: string; name: string }[];
		products: { id: string; name: string }[];
		onpick: (pick: AddPick) => void;
		onother: () => void;
		onresale: () => void;
		onscan: () => void;
		/** A barcode typed or sent by a wedge scanner, then Enter; returns what to say. */
		onbarcode: (code: string) => string;
	};

	let { items, products, onpick, onother, onresale, onscan, onbarcode }: Props = $props();

	let query = $state('');
	let active = $state(0);
	let input = $state<HTMLInputElement>();
	/** What the last barcode sent from here did, or why it was refused. */
	let message = $state('');
	let refused = $state(false);
	const listId = `add-row-${Math.random().toString(36).slice(2, 8)}`;

	const options = $derived.by((): AddPick[] => {
		const typed = query.trim();
		if (!typed) return [];
		const found: AddPick[] = addMatches(typed, items, products);
		// A barcode goes to the scan on Enter, so it is never offered as a new item name.
		if (barcodeInQuery(typed)) return found;
		// Nothing matches: one "New item" choice. Matches that aren't this exact name still
		// leave a way to add it as new, last.
		const exact = items.some((i) => i.name.trim().toLowerCase() === typed.toLowerCase());
		return exact ? found : [...found, { kind: 'new', name: typed }];
	});
	const label = (o: AddPick) =>
		o.kind === 'new' ? `New item "${o.name}"` : o.kind === 'resale' ? `${o.name} (resell)` : o.name;

	function pick(o: AddPick) {
		query = '';
		active = 0;
		onpick(o);
	}

	function onkeydown(e: KeyboardEvent) {
		if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
			if (!options.length) return;
			e.preventDefault();
			const step = e.key === 'ArrowDown' ? 1 : -1;
			active = (active + step + options.length) % options.length;
		} else if (e.key === 'Enter') {
			// Never submits the expense from here.
			e.preventDefault();
			const scanned = barcodeInQuery(query);
			if (scanned) {
				refused = scanned.code === null;
				message = scanned.code === null ? BAD_BARCODE : onbarcode(scanned.code);
				query = '';
				active = 0;
				return;
			}
			const o = options[active];
			if (o) pick(o);
		} else if (e.key === 'Escape' && query) {
			e.preventDefault();
			query = '';
			active = 0;
		}
	}

	/** Puts the cursor back in the add row, e.g. after a row is removed. */
	export function focus() {
		input?.focus();
	}
</script>

<div class="add-row">
	<div class="search">
		<input
			bind:this={input}
			bind:value={query}
			oninput={() => {
				active = 0;
				message = '';
			}}
			{onkeydown}
			role="combobox"
			aria-label="Add an item"
			aria-autocomplete="list"
			aria-expanded={options.length > 0}
			aria-controls={listId}
			aria-activedescendant={options.length ? `${listId}-${active}` : undefined}
			placeholder="Type an item, or scan…"
			autocomplete="off"
			autocapitalize="off"
			enterkeyhint="enter"
		/>
		{#if message}<p class="said" aria-live="polite" class:refused>{message}</p>{/if}
		<ul id={listId} role="listbox" aria-label="Matching items" hidden={!options.length}>
			{#each options as o, i (o.kind === 'new' ? 'new' : `${o.kind}:${o.id}`)}
				<!-- Mouse and touch pick here; the keyboard picks through the input. -->
				<!-- svelte-ignore a11y_click_events_have_key_events -->
				<li
					id="{listId}-{i}"
					role="option"
					aria-selected={i === active}
					class:active={i === active}
					onmousedown={(e) => e.preventDefault()}
					onclick={() => pick(o)}
				>
					{label(o)}
				</li>
			{/each}
		</ul>
	</div>
	<div class="adds">
		<button type="button" class="alt" onclick={onscan}>📷 Scan</button>
		<button type="button" class="alt" onclick={onother}>+ Other line</button>
		{#if products.length}
			<button type="button" class="alt" onclick={onresale}>+ Product to resell</button>
		{/if}
	</div>
</div>

<style>
	.add-row {
		margin: 0.5rem 0 0.75rem;
	}
	.search {
		position: relative;
	}
	.search input {
		width: 100%;
		max-width: 100%;
		border-style: dashed;
		border-color: var(--accent);
	}
	ul {
		list-style: none;
		margin: 0.25rem 0 0;
		padding: 0.25rem 0;
		border: 1px solid var(--border);
		border-radius: 6px;
		background: var(--bg);
	}
	.said {
		margin: 0.25rem 0 0;
	}
	.said.refused {
		color: var(--danger);
	}
	ul[hidden] {
		display: none;
	}
	li {
		display: flex;
		align-items: center;
		min-height: 44px;
		padding: 0 0.75rem;
		cursor: pointer;
		overflow-wrap: anywhere;
	}
	li.active {
		background: var(--accent-soft);
	}
	.adds {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		margin-top: 0.5rem;
	}
	.adds button {
		min-height: 44px;
		flex: 1 1 auto;
	}
	.alt {
		background: var(--accent-soft);
		color: var(--text);
	}
</style>
