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
		addAction: 'add',
		items: () => data.items,
		selected: data.selected,
		adding: data.adding,
		form
	});
</script>

<svelte:head><title>Expense categories</title></svelte:head>

<a class="back" href="/settings">← Settings</a>
<h1>Expense categories</h1>

<ListSheet
	title={sheet.adding ? 'Add a category' : (sheet.current?.name ?? '')}
	open={sheet.open}
	onclose={sheet.close}
>
	{#if sheet.adding}
		<form method="post" action="?/add" use:enhance={sheet.submit}>
			<label>
				Name
				<input name="name" required maxlength="40" value={sheet.typed('add')?.name ?? ''} />
			</label>
			{#if sheet.errorFor('add', 'name', null)}<p role="alert">
					{sheet.errorFor('add', 'name', null)}
				</p>{/if}
			<button type="submit" disabled={sheet.posting}>Add</button>
		</form>
	{:else if sheet.current}
		<form method="post" action="?/rename" use:enhance={sheet.submit}>
			<input type="hidden" name="id" value={sheet.current.id} />
			<label>
				Name
				<input
					name="name"
					required
					maxlength="40"
					value={sheet.typed('rename')?.name ?? sheet.current.name}
				/>
			</label>
			{#if sheet.errorFor('rename', 'name')}<p role="alert">
					{sheet.errorFor('rename', 'name')}
				</p>{/if}
			<button type="submit" disabled={sheet.posting}>Save</button>
		</form>
		{#if sheet.current.canArchive}
			<div class="actions">
				<form method="post" action="?/archive" use:enhance={sheet.submit}>
					<input type="hidden" name="id" value={sheet.current.id} />
					<button type="submit" class="secondary" disabled={sheet.posting}>Archive</button>
				</form>
			</div>
		{/if}
		{#if sheet.errorFor('archive', 'category')}<p role="alert">
				{sheet.errorFor('archive', 'category')}
			</p>{/if}
	{/if}
</ListSheet>

<ListRows
	{sheet}
	{enhance}
	items={data.items}
	archived={data.archived}
	addLabel="+ add category"
	restoreAction="restore"
/>

<style>
	.back {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
	}
</style>
