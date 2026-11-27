<script lang="ts">
	import { onMount } from 'svelte';
	import type { StageDraft, StageUnit } from '../recipe-draft';
	import { UNITS, type UnitId } from '../units';

	type Props = {
		stage: StageDraft;
		/** The stage's number as shown on its chip. */
		number: number;
		/** Position in the recipe's own stages, 0-based, and how many there are. */
		index: number;
		count: number;
		/** The Kit switch's value: the stage's own choice, or the default from its containers. */
		kit: boolean;
		/** The default "Stored as" name, shown as the placeholder. */
		defaultOutputName: string;
		/** Field errors from the last refused save, by StageDraft field. */
		errors?: Record<string, string>;
		onkit: (on: boolean) => void;
		onmove: (by: -1 | 1) => void;
		/** Removes the stage, or returns why it can't be removed. */
		onremove: () => string | null;
		/** Closes the settings; `refocus` puts focus back on the stage chip. */
		onclose: (refocus: boolean) => void;
	};

	let {
		stage = $bindable(),
		number,
		index,
		count,
		kit,
		defaultOutputName,
		errors = {},
		onkit,
		onmove,
		onremove,
		onclose
	}: Props = $props();

	const finished = $derived(index === count - 1);
	const stores = $derived(finished || stage.stores);
	let refusal = $state<string | null>(null);
	let panel: HTMLElement | undefined = $state();
	let nameInput: HTMLInputElement | undefined = $state();

	const UNIT_KINDS: { id: StageUnit; label: string }[] = [
		{ id: 'batch', label: 'Batches' },
		{ id: 'count', label: 'Items' },
		{ id: 'mass', label: 'Weight' },
		{ id: 'volume', label: 'Volume' }
	];
	const DEFAULT_UNIT = { mass: 'g', volume: 'ml' } as const;
	const amountUnits = $derived(
		stage.unit === 'mass' || stage.unit === 'volume'
			? (Object.keys(UNITS) as UnitId[]).filter((u) => UNITS[u].dimension === stage.unit)
			: []
	);

	function setUnit(u: StageUnit) {
		stage.unit = u;
		if (u === 'mass' || u === 'volume') {
			const cur = stage.amountUnit as UnitId;
			if (!Object.hasOwn(UNITS, cur) || UNITS[cur].dimension !== u)
				stage.amountUnit = DEFAULT_UNIT[u];
		}
	}

	function remove() {
		refusal = onremove();
	}

	const id = (field: string) => `stage-${stage.key}-${field}`;
	const errId = (field: string) => (errors[field] ? `${id(field)}-err` : undefined);

	onMount(() => {
		nameInput?.focus();
		nameInput?.select();
		// A press outside the panel closes it; the stage chips toggle it themselves.
		const outside = (e: PointerEvent) => {
			const t = e.target as Element | null;
			if (!t || panel?.contains(t) || t.closest('[data-stage-chip]')) return;
			onclose(false);
		};
		document.addEventListener('pointerdown', outside);
		return () => document.removeEventListener('pointerdown', outside);
	});

	function onkeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			e.preventDefault();
			e.stopPropagation();
			onclose(true);
		}
	}
</script>

{#snippet error(field: string)}
	{#if errors[field]}<p class="err" role="alert" id={errId(field)}>{errors[field]}</p>{/if}
{/snippet}

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
	class="settings"
	role="dialog"
	aria-label="Stage {number} settings"
	tabindex="-1"
	bind:this={panel}
	{onkeydown}
>
	<p class="title">Stage {number}{finished ? ' - finished' : ''}</p>

	<label class="field">
		<span>Name</span>
		<input
			id={id('name')}
			autocomplete="off"
			bind:this={nameInput}
			bind:value={stage.name}
			aria-invalid={!!errors.name || undefined}
			aria-describedby={errId('name')}
		/>
	</label>
	{@render error('name')}

	<label class="switch">
		<input
			type="checkbox"
			role="switch"
			checked={stores}
			disabled={finished}
			onchange={(e) => (stage.stores = e.currentTarget.checked)}
		/>
		<span>Stores something</span>
	</label>
	{#if finished}
		<p class="hint">The last stage always stores: it's the finished item.</p>
	{/if}

	{#if stores}
		<label class="switch">
			<input
				type="checkbox"
				role="switch"
				checked={kit}
				onchange={(e) => onkit(e.currentTarget.checked)}
			/>
			<span>Kit</span>
		</label>
		<p class="hint">Measured out but not mixed. Only kits can go back to stock.</p>

		<label class="field">
			<span>Counted in</span>
			<select
				bind:value={() => stage.unit, setUnit}
				aria-invalid={!!errors.unit || undefined}
				aria-describedby={errId('unit')}
			>
				{#each UNIT_KINDS as u (u.id)}<option value={u.id}>{u.label}</option>{/each}
			</select>
		</label>
		{@render error('unit')}

		{#if stage.unit === 'count'}
			<label class="field">
				<span>Item name</span>
				<input autocomplete="off" placeholder="cookie" bind:value={stage.countLabel} />
			</label>
		{:else if stage.unit === 'mass' || stage.unit === 'volume'}
			<div class="field">
				<span id={id('makes')}>One batch makes</span>
				<span class="makes">
					<input
						aria-labelledby={id('makes')}
						inputmode="decimal"
						autocomplete="off"
						placeholder="600"
						bind:value={stage.amountPerBatch}
						aria-invalid={!!errors.amountPerBatch || undefined}
						aria-describedby={errId('amountPerBatch')}
					/>
					<select
						aria-label="One batch makes unit"
						bind:value={stage.amountUnit}
						aria-invalid={!!errors.amountUnit || undefined}
						aria-describedby={errId('amountUnit')}
					>
						{#each amountUnits as u (u)}<option value={u}>{UNITS[u].label}</option>{/each}
					</select>
				</span>
			</div>
			{@render error('amountPerBatch')}
			{@render error('amountUnit')}
		{/if}

		<label class="field">
			<span>Stored as</span>
			<input
				autocomplete="off"
				placeholder={defaultOutputName}
				bind:value={stage.outputName}
				aria-invalid={!!errors.outputName || undefined}
				aria-describedby={errId('outputName')}
			/>
		</label>
		{@render error('outputName')}
	{/if}

	<div class="actions">
		<button type="button" disabled={index === 0} onclick={() => onmove(-1)}>Move earlier</button>
		<button type="button" disabled={index === count - 1} onclick={() => onmove(1)}>
			Move later
		</button>
		<button type="button" class="danger" disabled={count < 2} onclick={remove}>
			Remove stage
		</button>
		<button type="button" class="done" onclick={() => onclose(true)}>Done</button>
	</div>
	{#if refusal}<p class="err" role="alert">{refusal}</p>{/if}
</div>

<style>
	.settings {
		position: absolute;
		z-index: 20;
		top: calc(100% + 4px);
		left: 0;
		box-sizing: border-box;
		width: min(22rem, 100%);
		padding: 10px 12px;
		border: 1px solid var(--border);
		border-radius: 8px;
		background: var(--bg);
		box-shadow: 0 4px 14px rgb(0 0 0 / 0.14);
		color: var(--text);
		font-family: system-ui, sans-serif;
		font-size: 0.875rem;
		text-transform: none;
		letter-spacing: normal;
	}
	.title {
		margin: 0 0 6px;
		color: var(--accent);
		font-weight: 700;
	}
	.field {
		display: flex;
		flex-direction: column;
		gap: 2px;
		margin: 0 0 8px;
	}
	.field > span:first-child {
		color: var(--text-dim);
		font-size: 0.8rem;
	}
	.field input,
	.field select {
		width: 100%;
		min-width: 0;
	}
	.makes {
		display: flex;
		gap: 6px;
	}
	.makes input {
		flex: 1 1 auto;
	}
	.makes select {
		flex: 0 0 6rem;
		width: auto;
	}
	.switch {
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: 32px;
		margin: 0 0 2px;
	}
	.hint {
		margin: 0 0 8px;
		color: var(--text-dim);
		font-size: 0.8rem;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		margin-top: 4px;
	}
	.actions button {
		min-height: 32px;
		padding: 0.2rem 0.6rem;
		font-size: 0.8rem;
	}
	.done {
		margin-left: auto;
	}
	.err {
		margin: 0 0 8px;
		color: var(--warn);
	}
	@media (pointer: coarse) {
		.switch,
		.actions button {
			min-height: 44px;
		}
		.switch input {
			width: 44px;
			height: 44px;
		}
	}
</style>
