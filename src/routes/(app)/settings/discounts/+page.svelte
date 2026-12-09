<script lang="ts">
	import { enhance } from '../../../../lib/backend/enhance';
	import ListRows from '../../../../lib/components/ListRows.svelte';
	import ListSheet from '../../../../lib/components/ListSheet.svelte';
	import { createListSheet } from '../../../../lib/components/list-sheet.svelte';
	import type { ActionDataOf } from '../../../../lib/backend/types';
	import type { PageProps } from './$types';

	let { data, form }: PageProps & { form: ActionDataOf<typeof import('./page.backend').actions> } =
		$props();

	// svelte-ignore state_referenced_locally
	const sheet = createListSheet({
		addAction: 'addDiscount',
		items: () => data.items,
		selected: data.selected,
		adding: data.adding,
		form
	});
</script>

<svelte:head><title>Saved discounts</title></svelte:head>

<a class="back" href="/settings">← Settings</a>
<h1>Saved discounts</h1>
<p class="dim">Type a percent like 10% or an amount like $2.00.</p>

<ListSheet
	title={sheet.adding ? 'Add a saved discount' : (sheet.current?.name ?? '')}
	open={sheet.open}
	onclose={sheet.close}
>
	{#if sheet.adding}
		<form method="post" action="?/addDiscount" use:enhance={sheet.submit}>
			<label>
				Name
				<input
					name="label"
					required
					maxlength="40"
					value={sheet.typed('addDiscount')?.label ?? ''}
				/>
			</label>
			{#if sheet.errorFor('addDiscount', 'label', null)}<p role="alert">
					{sheet.errorFor('addDiscount', 'label', null)}
				</p>{/if}
			<label>
				Amount (10% or $2.00)
				<input
					name="amount"
					required
					inputmode="decimal"
					value={sheet.typed('addDiscount')?.amount ?? ''}
				/>
			</label>
			{#if sheet.errorFor('addDiscount', 'amount', null)}<p role="alert">
					{sheet.errorFor('addDiscount', 'amount', null)}
				</p>{/if}
			<button type="submit" disabled={sheet.posting}>Add</button>
		</form>
	{:else if sheet.current}
		<form method="post" action="?/editDiscount" use:enhance={sheet.submit}>
			<input type="hidden" name="id" value={sheet.current.id} />
			<label>
				Name
				<input
					name="label"
					required
					maxlength="40"
					value={sheet.typed('editDiscount')?.label ?? sheet.current.name}
				/>
			</label>
			{#if sheet.errorFor('editDiscount', 'label')}<p role="alert">
					{sheet.errorFor('editDiscount', 'label')}
				</p>{/if}
			<label>
				Amount (10% or $2.00)
				<input
					name="amount"
					required
					inputmode="decimal"
					value={sheet.typed('editDiscount')?.amount ?? sheet.current.detail}
				/>
			</label>
			{#if sheet.errorFor('editDiscount', 'amount')}<p role="alert">
					{sheet.errorFor('editDiscount', 'amount')}
				</p>{/if}
			<button type="submit" disabled={sheet.posting}>Save</button>
		</form>
		<div class="actions">
			{#if sheet.index > 0}
				<form method="post" action="?/moveDiscount" use:enhance={sheet.submit}>
					<input type="hidden" name="id" value={sheet.current.id} />
					<input type="hidden" name="dir" value="up" />
					<button type="submit" class="secondary" disabled={sheet.posting}>Move up</button>
				</form>
			{/if}
			{#if sheet.index < data.items.length - 1}
				<form method="post" action="?/moveDiscount" use:enhance={sheet.submit}>
					<input type="hidden" name="id" value={sheet.current.id} />
					<input type="hidden" name="dir" value="down" />
					<button type="submit" class="secondary" disabled={sheet.posting}>Move down</button>
				</form>
			{/if}
			<form method="post" action="?/archiveDiscount" use:enhance={sheet.submit}>
				<input type="hidden" name="id" value={sheet.current.id} />
				<button type="submit" class="secondary" disabled={sheet.posting}>Archive</button>
			</form>
		</div>
		{#if sheet.errorFor('archiveDiscount', 'discount')}<p role="alert">
				{sheet.errorFor('archiveDiscount', 'discount')}
			</p>{/if}
	{/if}
</ListSheet>

<ListRows
	{sheet}
	{enhance}
	items={data.items}
	archived={data.archived}
	addLabel="+ add discount"
	restoreAction="restoreDiscount"
>
	{#snippet archivedName(item)}{item.name} · {item.detail}{/snippet}
</ListRows>

<style>
	.back {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
	}
	.dim {
		color: var(--text-dim);
		margin: 0.25rem 0 0.75rem;
	}
</style>
