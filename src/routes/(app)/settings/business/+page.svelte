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
	const s = $derived({ ...data.settings, ...(err?.card === 'business' ? err.values : {}) });
	// Keep the saved zone selectable even if the runtime list omits it (e.g. "UTC").
	const zones = $derived(
		s.timezone && !data.timeZones.includes(s.timezone)
			? [s.timezone, ...data.timeZones]
			: data.timeZones
	);
</script>

<svelte:head><title>Business</title></svelte:head>

<a class="back" href="/settings">← Settings</a>
<h1>Business</h1>

<SettingsCard
	id="business"
	title="Business"
	editing={editing === 'business'}
	onedit={() => {
		dismiss();
		editing = 'business';
	}}
	oncancel={() => {
		dismiss();
		editing = null;
	}}
	onsaved={() => (editing = null)}
	saved={shown?.card === 'business' && 'saved' in shown}
>
	{#snippet read()}
		<div class="row"><span>Business name</span><span>{data.settings?.businessName}</span></div>
		<div class="row"><span>Currency</span><span>{data.settings?.currency}</span></div>
		<div class="row"><span>Time zone</span><span>{data.settings?.timezone}</span></div>
	{/snippet}
	{#snippet form()}
		<label>
			Business name
			<input name="businessName" required value={s.businessName ?? ''} />
		</label>
		{#if err?.card === 'business' && err.fields.businessName}<p role="alert">
				{err.fields.businessName}
			</p>{/if}
		<label>
			Currency
			<input name="currency" maxlength="3" required value={s.currency ?? 'USD'} />
		</label>
		{#if err?.card === 'business' && err.fields.currency}<p role="alert">
				{err.fields.currency}
			</p>{/if}
		<label>
			Time zone
			<select name="timezone">
				{#each zones as zone (zone)}
					<option value={zone} selected={zone === s.timezone}>{zone}</option>
				{/each}
			</select>
		</label>
		{#if err?.card === 'business' && err.fields.timezone}<p role="alert">
				{err.fields.timezone}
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
