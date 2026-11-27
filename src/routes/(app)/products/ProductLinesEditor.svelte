<script lang="ts">
	import ItemCombobox, { NEW } from '../../../lib/components/ItemCombobox.svelte';
	import { gridKeys } from '../../../lib/grid-keys';
	import type { MatchOption } from '../../../lib/item-match';
	import type { UnitId } from '../../../lib/units';

	type Choice = {
		id: string;
		name: string;
		archived: boolean;
		displayUnit: UnitId;
		unitOptions: { id: UnitId; label: string }[];
	};
	type Line = {
		key: string;
		kind: 'content' | 'packaging';
		itemId: string;
		amount: string;
		unit: string;
		/** The typed name when a packaging row asks for a new item. */
		newName?: string;
	};

	let {
		lines = $bindable(),
		contentChoices,
		packagingChoices,
		fields = undefined
	}: {
		lines: Line[];
		contentChoices: Choice[];
		packagingChoices: Choice[];
		fields?: Record<string, string>;
	} = $props();

	const uid = $props.id();
	const choicesOf = (kind: Line['kind']) =>
		kind === 'content' ? contentChoices : packagingChoices;
	const choiceOf = (l: Line) => choicesOf(l.kind).find((c) => c.id === l.itemId);

	function options(l: Line): MatchOption[] {
		return choicesOf(l.kind)
			.filter((c) => !c.archived || c.id === l.itemId)
			.map((c) => ({ id: c.id, label: c.name, note: c.archived ? '(archived)' : undefined }));
	}

	function unitChoices(l: Line) {
		return choiceOf(l)?.unitOptions ?? [{ id: 'each' as UnitId, label: 'each' }];
	}

	/** A newly picked item brings its own unit unless the row's current unit still fits. */
	function pick(l: Line, id: string) {
		if (id === NEW || !id) return;
		const c = choicesOf(l.kind).find((x) => x.id === id);
		if (c && !c.unitOptions.some((u) => u.id === l.unit)) l.unit = c.displayUnit;
	}

	function add(kind: Line['kind']) {
		lines.push({ key: crypto.randomUUID(), kind, itemId: '', amount: '1', unit: 'each' });
	}

	function remove(key: string) {
		const i = lines.findIndex((l) => l.key === key);
		if (i >= 0) lines.splice(i, 1);
	}

	const indexOf = (l: Line) => lines.indexOf(l);
	const err = (l: Line, f: string) => fields?.[`lines.${indexOf(l)}.${f}`];
	const sections = [
		{ kind: 'content', title: 'Contents', hint: 'made item' },
		{ kind: 'packaging', title: 'Packaging', hint: 'box, label' }
	] as const;
	const rowsOf = (kind: Line['kind']) => lines.filter((l) => l.kind === kind);
	const keysFor = (kind: Line['kind']) => ({
		onAddRow: () => add(kind),
		addCol: 0,
		onRemoveRow: (row: number) => {
			const key = rowsOf(kind)[row]?.key;
			if (key) remove(key);
		}
	});
</script>

<input type="hidden" name="lines" value={JSON.stringify(lines)} />

{#each sections as s (s.kind)}
	<section class="sec" aria-labelledby="{uid}-{s.kind}">
		<h3 id="{uid}-{s.kind}">{s.title}</h3>
		<div class="rows" use:gridKeys={keysFor(s.kind)}>
			{#each rowsOf(s.kind) as l (l.key)}
				<div class="row" data-grid-row>
					<div class="amt">
						<input
							data-grid-cell
							inputmode="decimal"
							autocomplete="off"
							aria-label="{s.title} amount"
							aria-invalid={err(l, 'amount') ? 'true' : undefined}
							bind:value={l.amount}
						/>
					</div>
					<div class="unit">
						<select aria-label="{s.title} unit" bind:value={l.unit}>
							{#each unitChoices(l) as u (u.id)}
								<option value={u.id}>{u.label}</option>
							{/each}
						</select>
					</div>
					<div class="item">
						<ItemCombobox
							options={options(l)}
							bind:value={l.itemId}
							bind:newName={
								() => (s.kind === 'packaging' ? (l.newName ?? '') : ''),
								(v) => {
									if (s.kind === 'packaging') l.newName = v;
								}
							}
							label="{s.title} item"
							placeholder={s.hint}
							invalid={!!err(l, 'item')}
							onpick={(v) => pick(l, v)}
						/>
					</div>
					<button type="button" class="rm" aria-label="Remove line" onclick={() => remove(l.key)}>
						&times;
					</button>
					{#if err(l, 'item')}<p class="e" role="alert">{err(l, 'item')}</p>{/if}
					{#if err(l, 'amount')}<p class="e" role="alert">{err(l, 'amount')}</p>{/if}
					{#if err(l, 'unit')}<p class="e" role="alert">{err(l, 'unit')}</p>{/if}
				</div>
			{/each}
		</div>
		<button type="button" class="add" onclick={() => add(s.kind)}>
			Add {s.title.toLowerCase()} line
		</button>
	</section>
{/each}

<style>
	.sec {
		margin: 1rem 0;
	}
	h3 {
		font-size: 0.75rem;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--accent);
		margin: 0 0 0.25rem;
	}
	.row {
		display: grid;
		grid-template-columns: 4.5rem 5.5rem minmax(0, 1fr) auto;
		align-items: center;
		gap: 0 0.25rem;
		padding: 0.15rem 0;
		border-bottom: 1px dashed var(--border);
	}
	.amt input {
		width: 100%;
		text-align: right;
		min-height: 36px;
	}
	.unit select {
		width: 100%;
		min-height: 36px;
		color: var(--text-dim);
	}
	.item {
		min-width: 0;
	}
	.rm {
		min-width: 36px;
		min-height: 36px;
		border: 0;
		background: transparent;
		color: var(--text-dim);
		font-size: 1.2rem;
		cursor: pointer;
	}
	.e {
		grid-column: 1 / -1;
		margin: 0 0 0.25rem;
		color: var(--warn);
		font-size: 0.85rem;
	}
	.add {
		margin-top: 0.4rem;
		min-height: 36px;
	}
	@media (pointer: coarse) {
		.amt input,
		.unit select,
		.rm,
		.add {
			min-height: 44px;
		}
		.rm {
			min-width: 44px;
		}
	}
</style>
