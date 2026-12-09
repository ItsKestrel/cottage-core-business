<script lang="ts">
	import SettingsCard from '../../../../lib/components/SettingsCard.svelte';
	import type { CardId } from '../../../../lib/core/settings-form';
	import type { ActionDataOf } from '../../../../lib/backend/types';
	import type { PageProps } from './$types';

	let {
		data,
		form: result
	}: PageProps & { form: ActionDataOf<typeof import('./page.backend').actions> } = $props();
	let seen = $state.raw<unknown>(null);
	const shown = $derived(result !== seen ? result : null);
	const dismiss = () => (seen = result);
	// svelte-ignore state_referenced_locally
	let editing = $state<CardId | null>(
		data.edit ?? (result && !('saved' in result) ? result.card : null)
	);
	// Bound, so a tick made before the page's script loads survives hydration.
	// svelte-ignore state_referenced_locally
	let barcodeLookup = $state(data.settings?.barcodeLookup ?? false);
</script>

<svelte:head><title>Expenses</title></svelte:head>

<a class="back" href="/settings">← Settings</a>
<h1>Expenses</h1>

<a class="catlink" href="/settings/categories">Expense categories ›</a>

<SettingsCard
	id="barcodes"
	title="Barcode lookup"
	note="Only the barcode is sent."
	editing={editing === 'barcodes'}
	onedit={() => {
		dismiss();
		barcodeLookup = data.settings?.barcodeLookup ?? false;
		editing = 'barcodes';
	}}
	oncancel={() => {
		dismiss();
		editing = null;
	}}
	onsaved={() => (editing = null)}
	saved={shown?.card === 'barcodes' && 'saved' in shown}
>
	{#snippet read()}
		<div class="row">
			<span>Suggest names for unknown barcodes (Open Food Facts)</span>
			<span>{data.settings?.barcodeLookup ? 'On' : 'Off'}</span>
		</div>
	{/snippet}
	{#snippet form()}
		<label class="check">
			<input type="checkbox" name="barcodeLookup" bind:checked={barcodeLookup} />
			Suggest names for unknown barcodes (Open Food Facts)
		</label>
	{/snippet}
</SettingsCard>

<style>
	.back {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
	}
	.row {
		display: flex;
		justify-content: space-between;
		gap: 0.5rem;
		padding: 0.3rem 0;
		border-bottom: 1px solid var(--border);
	}
	.row span:last-child {
		text-align: right;
	}
	.check {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		min-height: 44px;
		margin: 0;
	}
	.catlink {
		display: flex;
		align-items: center;
		min-height: 48px;
		border-bottom: 1px solid var(--border);
		margin-bottom: 1rem;
	}
</style>
