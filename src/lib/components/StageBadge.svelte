<script lang="ts">
	type StageOption = {
		value: string;
		label: string;
		number?: number;
		/** 'new' is "New stage...": never chosen by stepping with the arrow keys. */
		kind?: 'new';
	};

	type Props = {
		value: string;
		options: StageOption[];
		onchange?: (value: string) => void;
		/** Marks the select invalid (aria-invalid). */
		invalid?: boolean;
		/** Ids of the elements describing it, such as its error (aria-describedby). */
		describedBy?: string;
		/**
		 * A row that brings in another recipe's whole stage chain: the face is that recipe's
		 * dashed link chip instead of the stage, as in the mockup. The select still picks a stage.
		 */
		linked?: string;
	};

	let {
		value = $bindable(''),
		options,
		onchange,
		invalid = false,
		describedBy,
		linked
	}: Props = $props();

	const current = $derived(options.find((o) => o.value === value));

	/*
	 * Arrow keys on a closed select, as in ContainerBadge: on Windows and Linux they step the
	 * value and fire change at once. Landing on "New stage..." that way is not reported and the
	 * select goes back, so stepping never makes a stage by accident. A pointer press clears it.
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
		current?.number != null
			? `var(--badge-${((((current.number - 1) % 8) + 8) % 8) + 1})`
			: undefined
	);
	/** The chip's text: the option label is "3 Roll & cut"; the face shows it whole. */
	const text = $derived(current?.label ?? '-');
</script>

<span class="stage" class:link={!!linked} class:none={!current} class:invalid style:--fill={fill}>
	<span class="face" aria-hidden="true">
		{#if linked}<span class="icon">&#128279;</span> {linked}{:else}{text}{/if}
	</span>
	<select
		aria-label="Stage"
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
	/* The mockup's stage chip, with ContainerBadge's see-through select laid over it. */
	.stage {
		position: relative;
		display: inline-flex;
		align-items: center;
		max-width: 100%;
		min-width: 0;
		vertical-align: middle;
	}
	.face {
		display: inline-block;
		box-sizing: border-box;
		min-width: 0;
		max-width: 100%;
		overflow: hidden;
		padding: 2px 7px;
		border: 1px solid transparent;
		border-radius: 10px;
		background: color-mix(in srgb, var(--fill, var(--accent)) 16%, var(--bg));
		color: color-mix(in srgb, var(--fill, var(--accent)) 70%, var(--text));
		font-family: system-ui, sans-serif;
		font-size: 0.72rem;
		line-height: 1.35;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.link .face,
	.none .face {
		border: 1px dashed var(--accent);
		background: var(--bg);
		color: var(--accent);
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
	.stage:has(select:focus-visible) {
		border-radius: 10px;
		outline: 2px solid var(--accent);
		outline-offset: 2px;
	}
	/* The small caret beside the chip: on hover or keyboard focus, always on touch. */
	.stage::after {
		content: '\25BE' / '';
		margin-left: 2px;
		color: var(--text-dim);
		font-family: system-ui, sans-serif;
		font-size: 9px;
		line-height: 1;
		pointer-events: none;
		visibility: hidden;
	}
	.stage:hover::after,
	.stage:has(select:focus-visible)::after {
		visibility: visible;
	}
	@media (hover: none) {
		.stage::after {
			visibility: visible;
		}
	}
	@media (pointer: coarse) {
		.stage {
			min-height: 44px;
		}
	}
</style>
