<script module lang="ts">
	/** Value meaning "a new item named newName". */
	export const NEW = '__new';
</script>

<script lang="ts">
	import { onMount } from 'svelte';
	import { matchOptions, resolveTyped, type MatchOption } from '../item-match';

	type Props = {
		options: MatchOption[];
		value: string;
		newName: string;
		label?: string;
		invalid?: boolean;
		describedBy?: string;
		id?: string;
		/** Hint shown while the cell is empty, such as "ingredient". */
		placeholder?: string;
		onpick?: (value: string) => void;
	};

	let {
		options,
		value = $bindable(''),
		newName = $bindable(''),
		label = 'Item',
		invalid = false,
		describedBy,
		id,
		placeholder,
		onpick
	}: Props = $props();

	type Entry = { kind: 'option'; option: MatchOption } | { kind: 'new'; name: string };
	type Group = { name: string; start: number; entries: Entry[] };

	const uid = $props.id();
	const inputId = $derived(id ?? `${uid}-input`);
	const listId = `${uid}-list`;
	const tagId = `${uid}-tag`;
	const optId = (i: number) => `${uid}-opt-${i}`;

	function labelFor(v: string, name: string): string {
		if (v === NEW) return name;
		if (!v) return '';
		return options.find((o) => o.id === v)?.label ?? '';
	}

	// The typed text is local state seeded from the props, so a re-render never loses it.
	// svelte-ignore state_referenced_locally
	let text = $state(labelFor(value, newName));
	let open = $state(false);
	let active = $state(0);
	let focused = false;
	let input: HTMLInputElement | undefined = $state();
	// svelte-ignore state_referenced_locally
	let seen = text;

	// Follow outside changes to the value (a reset, a restored draft, a row removed under the
	// cursor). Only a real change counts, so text typed before hydration is not overwritten.
	// While focused, text the owner has typed away from the old label is kept; otherwise the
	// text follows the new value, so blur does not resolve stale text over it.
	$effect(() => {
		const next = labelFor(value, newName);
		if (next === seen) return;
		const prev = seen;
		seen = next;
		if (!focused || text === prev) text = next;
	});

	// Text typed before hydration fired no input event. If focus has already left the cell,
	// resolve it now so the bound value matches what is shown; if still focused, blur will.
	onMount(() => {
		focused = document.activeElement === input;
		if (!focused && text !== labelFor(value, newName)) resolveText();
	});

	const groups = $derived.by((): Group[] => {
		const resolved = resolveTyped(text, options);
		let found = matchOptions(text, options);
		if (resolved.kind === 'pick') {
			const exact = options.find((o) => o.id === resolved.id);
			if (exact) found = [exact, ...found.filter((o) => o.id !== exact.id)];
		}
		const byGroup = new Map<string, Entry[]>();
		for (const option of found) {
			const key = option.group ?? '';
			if (!byGroup.has(key)) byGroup.set(key, []);
			byGroup.get(key)!.push({ kind: 'option', option });
		}
		const out: Group[] = [];
		let start = 0;
		for (const [name, entries] of byGroup) {
			out.push({ name, start, entries });
			start += entries.length;
		}
		if (resolved.kind === 'new') {
			out.push({ name: '', start, entries: [{ kind: 'new', name: resolved.name }] });
		}
		return out;
	});

	const entries = $derived(groups.flatMap((g) => g.entries));
	const expanded = $derived(open && entries.length > 0);
	const highlighted = $derived(expanded ? Math.min(active, entries.length - 1) : -1);
	const describedByAll = $derived(
		[describedBy, value === NEW ? tagId : ''].filter(Boolean).join(' ') || undefined
	);

	$effect(() => {
		if (highlighted < 0) return;
		document.getElementById(optId(highlighted))?.scrollIntoView({ block: 'nearest' });
	});

	function setValue(next: string) {
		if (next === value) return;
		value = next;
		onpick?.(next);
	}

	function choose(entry: Entry) {
		if (entry.kind === 'new') {
			newName = entry.name;
			text = entry.name;
			setValue(NEW);
		} else {
			newName = '';
			text = entry.option.label;
			setValue(entry.option.id);
		}
		open = false;
	}

	function oninput(event: Event & { currentTarget: HTMLInputElement }) {
		text = event.currentTarget.value;
		if (value === NEW) newName = text;
		open = true;
		active = 0;
	}

	function onkeydown(event: KeyboardEvent) {
		// keyCode 229: Safari reports IME keys this way without isComposing.
		if (event.isComposing || event.keyCode === 229) return;
		const n = entries.length;
		if (event.key === 'ArrowDown') {
			event.preventDefault();
			if (!expanded) {
				open = true;
				active = 0;
			} else {
				active = (highlighted + 1) % n;
			}
		} else if (event.key === 'ArrowUp') {
			event.preventDefault();
			if (!expanded) {
				open = true;
				active = Math.max(n - 1, 0);
			} else {
				active = (highlighted - 1 + n) % n;
			}
		} else if (event.key === 'Enter') {
			if (highlighted < 0) return;
			event.preventDefault();
			choose(entries[highlighted]);
		} else if (event.key === 'Escape') {
			if (!expanded) return;
			event.preventDefault();
			event.stopPropagation();
			open = false;
		}
	}

	function onfocus() {
		focused = true;
	}

	function onblur() {
		focused = false;
		open = false;
		resolveText();
	}

	function resolveText() {
		// Unchanged text keeps the current pick, even when two items share a name.
		// A new item is always resolved, so an exact match to an existing item picks it.
		if (value !== NEW && text === labelFor(value, newName)) return;
		const resolved = resolveTyped(text, options);
		if (resolved.kind === 'pick') {
			newName = '';
			text = labelFor(resolved.id, '');
			setValue(resolved.id);
		} else if (resolved.kind === 'new') {
			newName = resolved.name;
			text = resolved.name;
			setValue(NEW);
		} else {
			newName = '';
			text = '';
			setValue('');
		}
	}
</script>

{#snippet optionRow(entry: Entry, i: number)}
	<!-- Keyboard use goes through the combobox input (aria-activedescendant), so options take no
	     focus and need no key handler of their own; the click is the mouse and touch path. -->
	<!-- svelte-ignore a11y_click_events_have_key_events -->
	<div
		id={optId(i)}
		class="option"
		class:active={i === highlighted}
		class:add={entry.kind === 'new'}
		role="option"
		tabindex="-1"
		aria-selected={i === highlighted}
		onclick={() => choose(entry)}
	>
		{#if entry.kind === 'new'}
			Add '{entry.name}' as a new item
		{:else}
			{entry.option.label}
			{#if entry.option.note}<span class="note">{entry.option.note}</span>{/if}
		{/if}
	</div>
{/snippet}

<div class="combo" class:invalid>
	<div class="field">
		<input
			id={inputId}
			type="text"
			role="combobox"
			aria-label={label}
			aria-autocomplete="list"
			aria-expanded={expanded}
			aria-controls={listId}
			aria-activedescendant={highlighted >= 0 ? optId(highlighted) : undefined}
			aria-invalid={invalid || undefined}
			aria-describedby={describedByAll}
			autocomplete="off"
			spellcheck="false"
			{placeholder}
			data-grid-cell
			bind:this={input}
			bind:value={text}
			{oninput}
			{onkeydown}
			{onfocus}
			{onblur}
		/>
		{#if value === NEW}<span class="tag" id={tagId}>New item</span>{/if}
	</div>
	<div
		class="list"
		id={listId}
		role="listbox"
		tabindex="-1"
		aria-label={`${label} suggestions`}
		hidden={!expanded}
		onmousedown={(e) => e.preventDefault()}
	>
		{#if expanded}
			{#each groups as group (group.start)}
				{#if group.name}
					<div class="group" role="group" aria-label={group.name}>
						<div class="heading" aria-hidden="true">{group.name}</div>
						{#each group.entries as entry, j (j)}
							{@render optionRow(entry, group.start + j)}
						{/each}
					</div>
				{:else}
					{#each group.entries as entry, j (j)}
						{@render optionRow(entry, group.start + j)}
					{/each}
				{/if}
			{/each}
		{/if}
	</div>
</div>

<style>
	.combo {
		position: relative;
		min-width: 0;
	}
	.field {
		display: flex;
		align-items: center;
		gap: 0.4rem;
	}
	input {
		flex: 1 1 auto;
		min-width: 0;
		width: 100%;
		min-height: 36px;
		font-family: inherit;
	}
	.invalid input {
		border-color: var(--warn);
	}
	.tag {
		flex: none;
		padding: 0.1rem 0.45rem;
		border: 1px solid var(--warn);
		border-radius: 999px;
		background: var(--warn-soft);
		color: var(--warn);
		font-family: system-ui, sans-serif;
		font-size: 0.75rem;
		white-space: nowrap;
	}
	.list {
		position: absolute;
		z-index: 20;
		top: calc(100% + 2px);
		left: 0;
		right: 0;
		min-width: 12rem;
		max-height: 18rem;
		overflow-y: auto;
		padding: 0.25rem 0;
		border: 1px solid var(--border);
		border-radius: 6px;
		background: var(--bg);
		color: var(--text);
		box-shadow: 0 4px 12px rgb(0 0 0 / 0.15);
		font-family: system-ui, sans-serif;
	}
	.list[hidden] {
		display: none;
	}
	.heading {
		padding: 0.3rem 0.75rem 0.1rem;
		color: var(--text-dim);
		font-size: 0.75rem;
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}
	.option {
		padding: 0.4rem 0.75rem;
		cursor: pointer;
	}
	.option:hover {
		background: var(--surface-alt);
	}
	.option.active {
		background: var(--accent-soft);
		box-shadow: inset 3px 0 0 var(--accent);
	}
	.option.add {
		color: var(--accent);
		font-weight: 600;
	}
	.option.add:not(:first-child) {
		border-top: 1px solid var(--border);
	}
	.note {
		margin-left: 0.35rem;
		color: var(--text-dim);
		font-size: 0.85em;
	}
	@media (pointer: coarse) {
		input {
			min-height: 44px;
		}
		.option {
			min-height: 44px;
			display: flex;
			align-items: center;
		}
	}
</style>
