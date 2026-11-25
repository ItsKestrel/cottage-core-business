<script lang="ts">
	type BadgeOption = {
		value: string;
		label: string;
		number?: number;
		kind?: 'oven' | 'new' | 'none';
	};

	type Props = {
		value: string;
		options: BadgeOption[];
		label?: string;
		/** Marks the select invalid (aria-invalid). */
		invalid?: boolean;
		/** Ids of the elements describing it, such as its error (aria-describedby). */
		describedBy?: string;
		onchange?: (value: string) => void;
	};

	let {
		value = $bindable(''),
		options,
		label = 'Container',
		invalid = false,
		describedBy,
		onchange
	}: Props = $props();

	const current = $derived(options.find((o) => o.value === value));
	const face = $derived.by((): 'number' | 'oven' | 'new' | 'none' => {
		if (current?.kind) return current.kind;
		return current?.number != null ? 'number' : 'none';
	});
	/*
	 * Arrow keys on a closed select: on Windows and Linux, ArrowUp/ArrowDown on a closed native
	 * select steps its value and fires change at once, with no list shown. Stepping past the last
	 * real choice would land on an option of kind 'new' and make something by accident. So when
	 * the change came from a plain ArrowUp/ArrowDown keydown and lands on a 'new' option, it is
	 * not reported and the select goes back to its previous value. Choosing a 'new' option by
	 * mouse, touch or from the opened list (Alt+ArrowDown, Space, F4, then Enter) still reports
	 * normally: those start with a pointer press or another key, which clears the flag.
	 */
	let select: HTMLSelectElement | undefined = $state();
	let stepped = false;

	function onkeydown(e: KeyboardEvent) {
		stepped =
			(e.key === 'ArrowUp' || e.key === 'ArrowDown') && !(e.altKey || e.metaKey || e.ctrlKey);
	}

	function setValue(next: string) {
		const wasStep = stepped;
		stepped = false;
		if (wasStep && options.find((o) => o.value === next)?.kind === 'new') {
			if (select) select.value = value;
			return;
		}
		value = next;
		onchange?.(next);
	}

	const fill = $derived(
		face === 'number' && current?.number != null
			? `var(--badge-${((((current.number - 1) % 8) + 8) % 8) + 1})`
			: undefined
	);
</script>

<span class="badge" class:dashed={face !== 'number'} class:invalid style:--fill={fill}>
	<span class="face" aria-hidden="true">
		{#if face === 'number'}
			{current?.number}
		{:else if face === 'oven'}
			&#9832;
		{:else if face === 'new'}
			+
		{:else}
			-
		{/if}
	</span>
	<select
		aria-label={label}
		aria-invalid={invalid || undefined}
		aria-describedby={describedBy}
		data-grid-cell
		bind:this={select}
		bind:value={() => value, setValue}
		{onkeydown}
		onpointerdown={() => (stepped = false)}
	>
		{#each options as option (option.value)}
			<option value={option.value}>{option.label}</option>
		{/each}
	</select>
</span>

<style>
	.badge {
		position: relative;
		display: inline-flex;
		flex: none;
		align-items: center;
		justify-content: center;
		width: 24px;
		height: 24px;
		border-radius: 50%;
	}
	.face {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		box-sizing: border-box;
		width: 24px;
		height: 24px;
		border-radius: 50%;
		background: var(--fill);
		color: var(--badge-text);
		font-family: system-ui, sans-serif;
		font-size: 0.75rem;
		font-weight: 700;
		line-height: 1;
	}
	.dashed .face {
		border: 1.5px dashed var(--text-dim);
		background: transparent;
		color: var(--text-dim);
		font-size: 0.85rem;
	}
	select {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		min-height: 0;
		margin: 0;
		padding: 0;
		border: 0;
		opacity: 0;
		cursor: pointer;
		/* 16px keeps iOS from zooming in when the picker opens. */
		font-size: 16px;
	}
	.invalid .face {
		box-shadow: 0 0 0 2px var(--warn);
	}
	.badge:has(select:focus-visible) {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
	}
	/* The mockup's small caret beside the badge: on hover or keyboard focus, always on touch. */
	.badge::after {
		content: '\25BE' / '';
		position: absolute;
		left: 100%;
		margin-left: 1px;
		color: var(--text-dim);
		font-family: system-ui, sans-serif;
		font-size: 9px;
		line-height: 1;
		pointer-events: none;
		visibility: hidden;
	}
	.badge:hover::after,
	.badge:has(select:focus-visible)::after {
		visibility: visible;
	}
	@media (hover: none) {
		.badge::after {
			visibility: visible;
		}
	}
	@media (pointer: coarse) {
		.badge {
			width: 44px;
			height: 44px;
		}
	}
</style>
