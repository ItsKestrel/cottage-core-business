<script lang="ts">
	import { untrack } from 'svelte';
	import { enhance } from '../../../../lib/backend/enhance';
	import type { SubmitFunction } from '$app/forms';
	import Pill from '../../../../lib/components/Pill.svelte';
	import Sheet from '../../../../lib/components/Sheet.svelte';
	import { actionErrors, actionValues } from '../../../../lib/item-page';
	import { UNITS, type UnitId } from '../../../../lib/units';
	import type { ActionDataOf } from '../../../../lib/backend/types';
	import type { PageData } from './$types';

	let {
		data,
		form
	}: { data: PageData; form: ActionDataOf<typeof import('./page.backend').actions> } = $props();

	type Row = NonNullable<PageData['variants']>[number];
	const variants = $derived(data.variants ?? []);

	const GROUPS: { label: string; dimension: string }[] = [
		{ label: 'Count', dimension: 'count' },
		{ label: 'Weight', dimension: 'mass' },
		{ label: 'Volume', dimension: 'volume' }
	];
	const unitsOf = (dimension: string) =>
		(Object.keys(UNITS) as UnitId[]).filter((u) => UNITS[u].dimension === dimension);

	// The sheet edits one variant ('new' adds one); a failed post reopens it with what was typed.
	const failed = (): string | null => {
		if (Object.keys(actionErrors(form, 'addVariant')).length) return 'new';
		if (Object.keys(actionErrors(form, 'editVariant')).length)
			return actionValues(form, 'editVariant').variantId ?? null;
		return null;
	};
	let editing = $state<string | null>(untrack(failed));
	let name = $state('');
	let unit = $state<string>('each');
	let countLabel = $state('');
	let gives = $state('');

	const fill = (v: Row | null, typed: Record<string, string> = {}) => {
		name = typed.name ?? v?.name ?? '';
		unit = typed.unit ?? v?.unitId ?? 'each';
		countLabel = typed.countLabel ?? v?.countLabel ?? '';
		gives = typed.gives ?? v?.givesInput ?? '';
	};
	const action = $derived(editing === 'new' ? 'addVariant' : 'editVariant');
	const errs = $derived(actionErrors(form, action));
	untrack(() => {
		const f = failed();
		if (f) fill(variants.find((v) => v.id === f) ?? null, actionValues(form, action));
	});
	$effect(() => {
		const f = failed();
		if (f)
			untrack(() => {
				editing = f;
				fill(variants.find((v) => v.id === f) ?? null, actionValues(form, action));
			});
	});

	const open = (v: Row | null) => {
		editing = v?.id ?? 'new';
		fill(v);
	};
	const close = () => (editing = null);

	let pending = $state<string | null>(null);
	const track =
		(key: string, done?: () => void): SubmitFunction =>
		() => {
			pending = key;
			return async ({ result, update }) => {
				try {
					await update({ reset: false });
					if (result.type === 'success') done?.();
				} finally {
					pending = null;
				}
			};
		};
</script>

<section class="variants" aria-labelledby="variants-title">
	<div class="head">
		<h2 id="variants-title">Variants</h2>
		<button type="button" class="alt" onclick={() => open(null)}>+ Add variant</button>
	</div>
	{#if variants.length === 0}
		<p class="dim">
			Parts recipes use on their own, like a yolk from an egg. Using one takes this item.
		</p>
	{:else}
		<ul>
			{#each variants as v (v.id)}
				<li class:needs={v.needsYield}>
					<div class="what">
						<strong>{v.name}</strong>
						{#if v.needsYield}
							<Pill gap="before">Enter the yield again</Pill>
						{:else}
							<span class="dim">{v.yieldText}</span>
						{/if}
					</div>
					<div class="actions">
						<button type="button" class="alt" onclick={() => open(v)}>Edit</button>
						<form method="post" action="?/archiveVariant" use:enhance={track(`archive-${v.id}`)}>
							<input type="hidden" name="variantId" value={v.id} />
							<button
								type="submit"
								class="alt"
								aria-label="Archive {v.name}"
								disabled={pending !== null}
							>
								Archive
							</button>
						</form>
					</div>
				</li>
			{/each}
		</ul>
	{/if}
	{#if data.archivedVariants.length}
		<details class="archived">
			<summary>Archived ({data.archivedVariants.length})</summary>
			<ul>
				{#each data.archivedVariants as v (v.id)}
					<li>
						<span class="dim">{v.name}</span>
						<form method="post" action="?/restoreVariant" use:enhance={track(`restore-${v.id}`)}>
							<input type="hidden" name="variantId" value={v.id} />
							<button
								type="submit"
								class="alt"
								aria-label="Restore {v.name}"
								disabled={pending !== null}
							>
								Restore
							</button>
						</form>
					</li>
				{/each}
			</ul>
		</details>
	{/if}
</section>

<Sheet
	title={editing === 'new' ? 'Add variant' : 'Edit variant'}
	open={editing !== null}
	onclose={close}
>
	<form method="post" action="?/{action}" use:enhance={track(action, close)}>
		{#if editing !== 'new'}<input type="hidden" name="variantId" value={editing} />{/if}
		<label>
			Name
			<input name="name" bind:value={name} autocomplete="off" required maxlength="80" />
		</label>
		{#if errs.name}<p role="alert">{errs.name}</p>{/if}
		{#if errs.item}<p role="alert">{errs.item}</p>{/if}
		<label>
			Unit
			<select name="unit" bind:value={unit}>
				{#each GROUPS as g (g.dimension)}
					<optgroup label={g.label}>
						{#each unitsOf(g.dimension) as u (u)}
							<option value={u}>{UNITS[u].label}</option>
						{/each}
					</optgroup>
				{/each}
			</select>
		</label>
		{#if errs.unit}<p role="alert">{errs.unit}</p>{/if}
		{#if UNITS[unit as UnitId]?.dimension === 'count'}
			<label>
				Counted as <span class="dim">(optional, like yolk)</span>
				<input name="countLabel" bind:value={countLabel} autocomplete="off" maxlength="40" />
			</label>
		{/if}
		<label>
			One {data.variantParent} gives
			<span class="gives">
				<input name="gives" bind:value={gives} inputmode="decimal" autocomplete="off" required />
				{UNITS[unit as UnitId]?.label ?? ''}
			</span>
		</label>
		{#if errs.gives}<p role="alert">{errs.gives}</p>{/if}
		{#if errs.variantId}<p role="alert">{errs.variantId}</p>{/if}
		<div class="buttons">
			<button type="submit" disabled={pending !== null}>Save</button>
			<button type="button" class="alt" onclick={close}>Cancel</button>
		</div>
	</form>
</Sheet>

<style>
	.variants {
		margin-top: 1.25rem;
	}
	.head {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 0.5rem;
	}
	h2 {
		margin: 0;
		font-size: 1.1rem;
	}
	ul {
		margin: 0.5rem 0 0;
		padding: 0;
		list-style: none;
	}
	li {
		display: flex;
		justify-content: space-between;
		align-items: center;
		flex-wrap: wrap;
		gap: 0.5rem;
		padding: 0.5rem 0;
		border-bottom: 1px solid var(--border);
	}
	li.needs .what strong {
		color: var(--warn);
	}
	.what {
		display: flex;
		flex-direction: column;
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.actions {
		display: flex;
		gap: 0.5rem;
	}
	form label {
		display: block;
		margin-bottom: 0.75rem;
	}
	.gives {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}
	.gives input {
		max-width: 8rem;
	}
	.buttons {
		display: flex;
		gap: 0.5rem;
	}
	button,
	.alt {
		min-height: 44px;
	}
	.alt {
		background: var(--surface-alt);
		color: var(--text);
		border: 1px solid var(--border);
	}
	.dim {
		color: var(--text-dim);
	}
	.archived {
		margin-top: 0.5rem;
	}
	.archived summary {
		min-height: 44px;
		display: flex;
		align-items: center;
		cursor: pointer;
	}
</style>
