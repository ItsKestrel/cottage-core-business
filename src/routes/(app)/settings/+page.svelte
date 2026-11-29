<script lang="ts">
	import { enhance } from '$app/forms';
	import { bpsToPercent } from '../../../lib/tax-rate';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	const s = $derived({ ...data.settings, ...form?.values });
	// Bound, so a tick made before the page's script loads survives hydration.
	// svelte-ignore state_referenced_locally
	let barcodeLookup = $state(s.barcodeLookup ?? false);
	// svelte-ignore state_referenced_locally
	let marginWarningPercent = $state(
		Number.isNaN(s.marginWarningPercent) ? '' : (s.marginWarningPercent ?? 30)
	);
	// svelte-ignore state_referenced_locally
	let bakingLockMinutes = $state(
		Number.isNaN(s.bakingLockMinutes) ? '' : (s.bakingLockMinutes ?? 60)
	);
	// svelte-ignore state_referenced_locally
	let taxMode = $state(s.taxMode ?? 'off');
	// svelte-ignore state_referenced_locally
	let taxRatePercent = $state(Number.isNaN(s.taxRateBps) ? '' : bpsToPercent(s.taxRateBps ?? 0));
	// Keep the saved zone selectable even if the runtime list omits it (e.g. "UTC").
	const zones = $derived(
		s.timezone && !data.timeZones.includes(s.timezone)
			? [s.timezone, ...data.timeZones]
			: data.timeZones
	);
</script>

<svelte:head><title>Settings</title></svelte:head>

<h1>Settings</h1>

<!-- An edit form: keep the saved values on screen instead of resetting the fields
     (their reset defaults are empty) after a successful save. -->
<form
	method="post"
	use:enhance={() =>
		({ update }) =>
			update({ reset: false })}
>
	{#if form?.success}<p role="status">Saved.</p>{/if}

	<label>
		Business name
		<input name="businessName" required value={s.businessName ?? ''} />
	</label>
	{#if form?.fields?.businessName}<p role="alert">{form.fields.businessName}</p>{/if}

	<label>
		Currency
		<input name="currency" maxlength="3" required value={s.currency ?? 'USD'} />
	</label>
	{#if form?.fields?.currency}<p role="alert">{form.fields.currency}</p>{/if}

	<label>
		Time zone
		<select name="timezone">
			{#each zones as zone (zone)}
				<option value={zone} selected={zone === s.timezone}>{zone}</option>
			{/each}
		</select>
	</label>
	{#if form?.fields?.timezone}<p role="alert">{form.fields.timezone}</p>{/if}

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
	{#if form?.fields?.autoLockMinutes}<p role="alert">{form.fields.autoLockMinutes}</p>{/if}

	<label>
		Purchases averaged for cost
		<input
			name="costWindow"
			type="number"
			min="1"
			max="10"
			inputmode="numeric"
			required
			value={Number.isNaN(s.costWindow) ? '' : (s.costWindow ?? 3)}
		/>
		<small>Cost uses the average of your last N purchases (1-10).</small>
	</label>
	{#if form?.fields?.costWindow}<p role="alert">{form.fields.costWindow}</p>{/if}

	<label>
		Margin warning below (%)
		<input
			name="marginWarningPercent"
			type="number"
			min="0"
			max="100"
			inputmode="numeric"
			required
			bind:value={marginWarningPercent}
		/>
		<small>Products below this margin are flagged. Prices never change on their own.</small>
	</label>
	{#if form?.fields?.marginWarningPercent}<p role="alert">
			{form.fields.marginWarningPercent}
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
			bind:value={bakingLockMinutes}
		/>
		<small>The baking view shows no money, so it can stay open longer.</small>
	</label>
	{#if form?.fields?.bakingLockMinutes}<p role="alert">{form.fields.bakingLockMinutes}</p>{/if}

	<fieldset class="tax">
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
		<small>Not required in every state. Check with a tax professional.</small>
	</fieldset>
	{#if form?.fields?.taxMode}<p role="alert">{form.fields.taxMode}</p>{/if}
	{#if form?.fields?.taxRateBps}<p role="alert">{form.fields.taxRateBps}</p>{/if}

	<label class="check">
		<input type="checkbox" name="barcodeLookup" bind:checked={barcodeLookup} />
		Suggest names for unknown barcodes (Open Food Facts)
	</label>
	<small>Off by default. Only the barcode is sent.</small>

	<button type="submit">Save</button>
</form>

<ul class="links">
	<li><a href="/settings/selling">Payment types and discounts</a></li>
	<li><a href="/settings/categories">Expense categories</a></li>
	<li><a href="/settings/users">Users</a></li>
	<li><a href="/settings/devices">Devices</a></li>
	<li><a href="/settings/backup">Backup</a></li>
	<li><a href="/account/pin">Change my PIN</a></li>
</ul>

<style>
	.check {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		min-height: 44px;
		margin: 0;
	}
	.tax {
		border: 1px solid var(--border);
		border-radius: 8px;
		margin: 1rem 0;
	}
	.links {
		list-style: none;
		padding: 0;
		margin: 1.5rem 0 0;
	}
	.links a {
		display: flex;
		align-items: center;
		min-height: 48px;
		border-bottom: 1px solid var(--border);
		text-decoration: none;
		color: var(--text);
	}
</style>
