<script lang="ts">
	import { enhance } from '../../../../lib/backend/enhance';
	import type { ActionDataOf } from '../../../../lib/backend/types';
	import { onMount } from 'svelte';
	import ListRows from '../../../../lib/components/ListRows.svelte';
	import ListSheet from '../../../../lib/components/ListSheet.svelte';
	import { createListSheet } from '../../../../lib/components/list-sheet.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps & { form: ActionDataOf<typeof import('./page.backend').actions> } =
		$props();

	// svelte-ignore state_referenced_locally
	const sheet = createListSheet({
		addAction: 'addPayment',
		items: () => data.items,
		selected: data.selected,
		adding: data.adding,
		form
	});

	let offline = $state<'ready' | 'unavailable' | null>(null);
	onMount(() => {
		offline = isSecureContext && 'serviceWorker' in navigator ? 'ready' : 'unavailable';
	});
</script>

<svelte:head><title>Payment types</title></svelte:head>

<a class="back" href="/settings">← Settings</a>
<h1>Payment types</h1>

{#if offline}
	<p class="dim" data-testid="offline-status">
		Offline selling:
		{offline === 'ready'
			? 'Ready on this device'
			: 'Not available at this address - it needs HTTPS (see the README).'}
	</p>
{/if}

<ListSheet
	title={sheet.adding ? 'Add a payment type' : (sheet.current?.name ?? '')}
	open={sheet.open}
	onclose={sheet.close}
>
	{#if sheet.adding}
		<form method="post" action="?/addPayment" use:enhance={sheet.submit}>
			<label>
				Name
				<input
					name="label"
					required
					maxlength="40"
					value={sheet.typed('addPayment')?.label ?? ''}
				/>
			</label>
			{#if sheet.errorFor('addPayment', 'label', null)}<p role="alert">
					{sheet.errorFor('addPayment', 'label', null)}
				</p>{/if}
			<label class="check">
				<input
					type="checkbox"
					name="isCash"
					checked={sheet.typed('addPayment') ? 'isCash' in sheet.typed('addPayment')! : false}
				/>
				Cash (counts change)
			</label>
			<button type="submit" disabled={sheet.posting}>Add</button>
		</form>
	{:else if sheet.current}
		<form method="post" action="?/renamePayment" use:enhance={sheet.submit}>
			<input type="hidden" name="id" value={sheet.current.id} />
			<label>
				Name
				<input
					name="label"
					required
					maxlength="40"
					value={sheet.typed('renamePayment')?.label ?? sheet.current.name}
				/>
			</label>
			{#if sheet.errorFor('renamePayment', 'label')}<p role="alert">
					{sheet.errorFor('renamePayment', 'label')}
				</p>{/if}
			<label class="check">
				<input
					type="checkbox"
					name="isCash"
					checked={sheet.typed('renamePayment')
						? 'isCash' in sheet.typed('renamePayment')!
						: sheet.current.isCash}
				/>
				Cash (counts change)
			</label>
			<button type="submit" disabled={sheet.posting}>Save</button>
		</form>
		<div class="actions">
			{#if sheet.index > 0}
				<form method="post" action="?/movePayment" use:enhance={sheet.submit}>
					<input type="hidden" name="id" value={sheet.current.id} />
					<input type="hidden" name="dir" value="up" />
					<button type="submit" class="secondary" disabled={sheet.posting}>Move up</button>
				</form>
			{/if}
			{#if sheet.index < data.items.length - 1}
				<form method="post" action="?/movePayment" use:enhance={sheet.submit}>
					<input type="hidden" name="id" value={sheet.current.id} />
					<input type="hidden" name="dir" value="down" />
					<button type="submit" class="secondary" disabled={sheet.posting}>Move down</button>
				</form>
			{/if}
			<form method="post" action="?/archivePayment" use:enhance={sheet.submit}>
				<input type="hidden" name="id" value={sheet.current.id} />
				<button type="submit" class="secondary" disabled={sheet.posting}>Archive</button>
			</form>
		</div>
		{#if sheet.errorFor('archivePayment', 'paymentType')}<p role="alert">
				{sheet.errorFor('archivePayment', 'paymentType')}
			</p>{/if}
	{/if}
</ListSheet>

<ListRows
	{sheet}
	items={data.items}
	archived={data.archived}
	addLabel="+ add payment type"
	restoreAction="restorePayment"
	{enhance}
/>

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
