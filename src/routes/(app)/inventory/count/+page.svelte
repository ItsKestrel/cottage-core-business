<script lang="ts">
	import { enhance } from '../../../../lib/backend/enhance';
	import BarcodeScanner from '../../../../lib/components/BarcodeScanner.svelte';
	import type { ActionDataOf } from '../../../../lib/backend/types';
	import type { PageProps } from './$types';

	let { data, form }: PageProps & { form: ActionDataOf<typeof import('./page.backend').actions> } =
		$props();

	const tabs = [
		{ kind: null, label: 'All' },
		{ kind: 'ingredient', label: 'Ingredients' },
		{ kind: 'packaging', label: 'Packaging' },
		{ kind: 'supply', label: 'Supplies' },
		{ kind: 'made', label: 'Made in-house' }
	];
	const tabHref = (kind: string | null) => (kind ? `?kind=${kind}` : '/inventory/count');
	const fields = $derived(
		(form && 'fields' in form ? form.fields : {}) as Record<string, string | undefined>
	);
	let scanned = $state('');
	function onscan(code: string) {
		const hit = data.barcodes.find((b) => b.code === code);
		if (!hit) return { message: 'Unknown barcode - add it to a package on the item page' };
		const input = document.getElementById(`c-${hit.itemId}`);
		if (!input) return { message: `${hit.itemName} is on the All tab` };
		input.focus();
		input.scrollIntoView({ block: 'center' });
		return { message: hit.itemName };
	}
	const adjusted = $derived(form && 'adjusted' in form ? form.adjusted : null);
</script>

<svelte:head><title>Stock count</title></svelte:head>

<h1>Stock count</h1>
<p><a class="textlink" href="/inventory">Back to inventory</a></p>

<nav class="tabs" aria-label="Item kind">
	{#each tabs as t (t.label)}
		<a href={tabHref(t.kind)} aria-current={data.kind === t.kind ? 'page' : undefined}>{t.label}</a>
	{/each}
</nav>

{#if adjusted !== null}
	<p role="status" class="saved">
		Saved. {adjusted === 1 ? '1 item' : `${adjusted} items`} adjusted.
	</p>
{/if}

<BarcodeScanner id="count-scan" label="Scan or type a barcode" bind:value={scanned} {onscan} />

{#if data.count === 0}
	<p>No items to count.</p>
{:else}
	<p class="dim">Type the actual amount only where it differs. Leave the rest blank.</p>
	<form method="post" action="?/save" use:enhance>
		<div class="shared">
			<label>
				Reason
				<input name="reason" value={data.defaultReason} autocomplete="off" />
			</label>
			<label>
				Date <small>(default today)</small>
				<input name="date" type="date" />
			</label>
		</div>
		{#if fields.reason}<p role="alert">{fields.reason}</p>{/if}
		{#if fields.occurredAt}<p role="alert">{fields.occurredAt}</p>{/if}

		{#each data.groups as g (g.kind)}
			<h2>{g.label}</h2>
			<ul class="rows">
				{#each g.items as item (item.id)}
					{#if item.byLot}
						<li>
							<span class="name">{item.name}</span>
							<span class="dim">
								Made items are counted by lot.
								<a class="textlink" href="/inventory/{item.id}">Count its lots</a>
							</span>
							{#if fields[`count:${item.id}`]}
								<p role="alert">{fields[`count:${item.id}`]}</p>
							{/if}
						</li>
					{:else}
						<li>
							<label for="c-{item.id}">
								<span class="name">{item.name}</span>
								<span class="dim">Expected {item.expected} {item.unitLabel}</span>
								{#if item.kind === 'made'}
									<span class="dim">Saved as a lot in the fridge</span>
								{/if}
							</label>
							<div class="entry">
								<input
									id="c-{item.id}"
									name="count:{item.id}"
									inputmode="decimal"
									autocomplete="off"
									placeholder={item.expected}
									aria-invalid={fields[`count:${item.id}`] ? 'true' : undefined}
								/>
								<span class="unit">{item.unitLabel}</span>
							</div>
							{#if fields[`count:${item.id}`]}
								<p role="alert">{fields[`count:${item.id}`]}</p>
							{/if}
						</li>
					{/if}
				{/each}
			</ul>
		{/each}

		<div class="bar"><button type="submit" class="save">Save count</button></div>
	</form>
{/if}

<style>
	.tabs {
		display: flex;
		flex-wrap: wrap;
		gap: 0.25rem;
		margin-bottom: 1rem;
	}
	.tabs a {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		padding: 0 0.9rem;
		border-radius: 6px;
		text-decoration: none;
		color: var(--text);
	}
	.tabs a[aria-current='page'] {
		background: var(--accent-soft);
		font-weight: 600;
	}
	.dim {
		color: var(--text-dim);
	}
	.saved {
		font-weight: 600;
	}
	.shared {
		display: grid;
		gap: 0.75rem;
		grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr));
	}
	.shared input {
		min-height: 44px;
		width: 100%;
	}
	.rows {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 0.5rem;
	}
	.rows li {
		display: grid;
		grid-template-columns: 1fr auto;
		align-items: center;
		gap: 0.25rem 0.75rem;
		padding: 0.5rem 0;
		border-bottom: 1px solid var(--border);
	}
	.rows label {
		display: grid;
		min-width: 0;
	}
	.name {
		font-weight: 700;
		overflow-wrap: anywhere;
	}
	.entry {
		display: flex;
		align-items: center;
		gap: 0.4rem;
	}
	.entry input {
		width: 7rem;
		min-height: 52px;
		font-size: 1.25rem;
		text-align: right;
	}
	.unit {
		min-width: 2.5rem;
		color: var(--text-dim);
	}
	.rows li p {
		grid-column: 1 / -1;
		margin: 0;
		color: var(--warn);
	}
	.bar {
		position: sticky;
		bottom: 0;
		padding: 0.75rem 0;
		background: var(--bg, Canvas);
	}
	.save {
		width: 100%;
		min-height: 52px;
		font-size: 1.1rem;
	}
</style>
