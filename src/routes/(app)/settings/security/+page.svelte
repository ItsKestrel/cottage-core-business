<script lang="ts">
	import SettingsCard from '../../../../lib/components/SettingsCard.svelte';
	import type { CardId } from '../../../../lib/core/settings-form';
	import type { ActionDataOf } from '../../../../lib/backend/types';
	import type { PageProps } from './$types';

	let {
		data,
		form: result
	}: PageProps & { form: ActionDataOf<typeof import('./page.backend').actions> } = $props();
	// svelte-ignore state_referenced_locally
	let editing = $state<CardId | null>(
		data.edit ?? (result && !('saved' in result) ? result.card : null)
	);
	// Feedback from the last save shows until a card's Edit or Cancel is used.
	let seen = $state.raw<unknown>(null);
	const shown = $derived(result !== seen ? result : null);
	const dismiss = () => (seen = result);
	const err = $derived(shown && 'fields' in shown ? shown : null);
	const s = $derived({ ...data.settings, ...(err?.card === 'locks' ? err.values : {}) });
	// svelte-ignore state_referenced_locally
	let baking = $state<number | string>(
		Number.isNaN(s.bakingLockMinutes) ? '' : (s.bakingLockMinutes ?? 60)
	);
</script>

<svelte:head><title>Auto-lock</title></svelte:head>

<a class="back" href="/settings">← Settings</a>
<h1>Auto-lock</h1>

<SettingsCard
	id="locks"
	title="Auto-lock"
	note="The baking view shows no money, so it can stay open longer."
	editing={editing === 'locks'}
	onedit={() => {
		dismiss();
		baking = data.settings?.bakingLockMinutes ?? 60;
		editing = 'locks';
	}}
	oncancel={() => {
		dismiss();
		editing = null;
	}}
	onsaved={() => (editing = null)}
	saved={shown?.card === 'locks' && 'saved' in shown}
>
	{#snippet read()}
		<div class="row">
			<span>Auto-lock after</span><span>{data.settings?.autoLockMinutes} minutes</span>
		</div>
		<div class="row">
			<span>Baking view auto-lock</span>
			<span>
				{data.settings?.bakingLockMinutes ? `${data.settings.bakingLockMinutes} minutes` : 'never'}
			</span>
		</div>
	{/snippet}
	{#snippet form()}
		<label>
			Auto-lock after (minutes)
			<input
				name="autoLockMinutes"
				type="number"
				min="1"
				max="60"
				inputmode="numeric"
				required
				value={Number.isNaN(s.autoLockMinutes) ? '' : (s.autoLockMinutes ?? 5)}
			/>
		</label>
		{#if err?.card === 'locks' && err.fields.autoLockMinutes}<p role="alert">
				{err.fields.autoLockMinutes}
			</p>{/if}
		<label>
			Baking view auto-lock (minutes, 0 = never)
			<input
				name="bakingLockMinutes"
				type="number"
				min="0"
				max="240"
				inputmode="numeric"
				required
				bind:value={baking}
			/>
		</label>
		{#if err?.card === 'locks' && err.fields.bakingLockMinutes}<p role="alert">
				{err.fields.bakingLockMinutes}
			</p>{/if}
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
</style>
