<script lang="ts">
	import SettingsCard from '../../../../lib/components/SettingsCard.svelte';
	import type { CardId } from '../../../../lib/core/settings-form';
	import { bpsToPercent } from '../../../../lib/tax-rate';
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
	const s = $derived({ ...data.settings });
	const tax = $derived({ ...s, ...(err?.card === 'tax' ? err.values : {}) });
	const cost = $derived({ ...s, ...(err?.card === 'cost' ? err.values : {}) });
	const taxLabels = {
		off: 'Off',
		added: 'Added at checkout',
		included: 'Included in price'
	} as const;
	// svelte-ignore state_referenced_locally
	let taxMode = $state(tax.taxMode ?? 'off');
	// svelte-ignore state_referenced_locally
	let taxRatePercent = $state(
		Number.isNaN(tax.taxRateBps) ? '' : bpsToPercent(tax.taxRateBps ?? 0)
	);
	// svelte-ignore state_referenced_locally
	let costWindow = $state<number | string>(
		Number.isNaN(cost.costWindow) ? '' : (cost.costWindow ?? 3)
	);
	// svelte-ignore state_referenced_locally
	let margin = $state<number | string>(
		Number.isNaN(cost.marginWarningPercent) ? '' : (cost.marginWarningPercent ?? 30)
	);
	const step = (d: number) => {
		const n = Number(costWindow) || 0;
		costWindow = Math.min(10, Math.max(1, n + d));
	};
</script>

<svelte:head><title>Money</title></svelte:head>

<a class="back" href="/settings">← Settings</a>
<h1>Money</h1>

<SettingsCard
	id="tax"
	title="Sales tax"
	note="Events can use their own rate. Not required in every state. Check with a tax professional."
	editing={editing === 'tax'}
	onedit={() => {
		dismiss();
		taxMode = s.taxMode ?? 'off';
		taxRatePercent = bpsToPercent(s.taxRateBps ?? 0);
		editing = 'tax';
	}}
	oncancel={() => {
		dismiss();
		editing = null;
	}}
	onsaved={() => (editing = null)}
	saved={shown?.card === 'tax' && 'saved' in shown}
>
	{#snippet read()}
		<div class="row"><span>Sales tax</span><span>{taxLabels[s.taxMode ?? 'off']}</span></div>
		{#if s.taxMode && s.taxMode !== 'off'}
			<div class="row">
				<span>Default rate</span><span>{bpsToPercent(s.taxRateBps ?? 0)}%</span>
			</div>
		{/if}
	{/snippet}
	{#snippet form()}
		<fieldset>
			<legend>Sales tax</legend>
			{#each [['off', 'Off'], ['added', 'Added at checkout'], ['included', 'Included in price']] as [v, l] (v)}
				<label class="check">
					<input type="radio" name="taxMode" value={v} bind:group={taxMode} />
					{l}
				</label>
			{/each}
			<label>
				Default rate (%)
				<input
					name="taxRatePercent"
					inputmode="decimal"
					placeholder="7.25"
					bind:value={taxRatePercent}
				/>
			</label>
		</fieldset>
		{#if err?.card === 'tax' && err.fields.taxMode}<p role="alert">{err.fields.taxMode}</p>{/if}
		{#if err?.card === 'tax' && err.fields.taxRateBps}<p role="alert">
				{err.fields.taxRateBps}
			</p>{/if}
	{/snippet}
</SettingsCard>

<SettingsCard
	id="cost"
	title="Cost and margin"
	note="Prices never change on their own."
	editing={editing === 'cost'}
	onedit={() => {
		dismiss();
		costWindow = s.costWindow ?? 3;
		margin = s.marginWarningPercent ?? 30;
		editing = 'cost';
	}}
	oncancel={() => {
		dismiss();
		editing = null;
	}}
	onsaved={() => (editing = null)}
	saved={shown?.card === 'cost' && 'saved' in shown}
>
	{#snippet read()}
		<div class="row"><span>Cost averages</span><span>last {s.costWindow} purchases</span></div>
		<div class="row">
			<span>Warn when margin is under</span><span>{s.marginWarningPercent}%</span>
		</div>
	{/snippet}
	{#snippet form()}
		<label for="costWindow">Purchases averaged for cost</label>
		<div class="stepper">
			<button type="button" aria-label="Fewer purchases" onclick={() => step(-1)}>−</button>
			<input
				id="costWindow"
				name="costWindow"
				type="number"
				min="1"
				max="10"
				inputmode="numeric"
				required
				bind:value={costWindow}
			/>
			<button type="button" aria-label="More purchases" onclick={() => step(1)}>+</button>
		</div>
		<small>Cost uses the average of your last N purchases (1-10).</small>
		{#if err?.card === 'cost' && err.fields.costWindow}<p role="alert">
				{err.fields.costWindow}
			</p>{/if}
		<label>
			Margin warning below (%)
			<input
				name="marginWarningPercent"
				type="number"
				min="0"
				max="100"
				inputmode="numeric"
				required
				bind:value={margin}
			/>
		</label>
		{#if err?.card === 'cost' && err.fields.marginWarningPercent}<p role="alert">
				{err.fields.marginWarningPercent}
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
	.check {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		min-height: 44px;
		margin: 0;
	}
	.stepper {
		display: flex;
		gap: 0.5rem;
		align-items: center;
	}
	.stepper button {
		min-width: 44px;
		min-height: 44px;
	}
	.stepper input {
		flex: 1;
		min-width: 0;
	}
</style>
