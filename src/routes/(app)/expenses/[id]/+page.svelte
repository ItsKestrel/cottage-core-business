<script lang="ts">
	import AppImage from '../../../../lib/components/AppImage.svelte';
	import DownloadLink from '../../../../lib/components/DownloadLink.svelte';
	import { enhance } from '../../../../lib/backend/enhance';
	import { untrack } from 'svelte';
	import type { ActionDataOf } from '../../../../lib/backend/types';
	import type { PageProps } from './$types';
	import Sheet from '../../../../lib/components/Sheet.svelte';

	let { data, form }: PageProps & { form: ActionDataOf<typeof import('./page.backend').actions> } =
		$props();

	// Errors show only next to the form that produced them.
	const errs = (action: string) =>
		(form && 'action' in form && form.action === action && 'fields' in form
			? (form.fields as Record<string, string>)
			: {}) as Record<string, string>;
	// After a save or void that re-costed later make sessions and packs.
	const recosted = $derived(
		form && 'recosted' in form ? (form.recosted as string | null) : data.recosted
	);
	const kept = (action: string) =>
		form && 'action' in form && form.action === action && 'values' in form
			? ((form.values as Record<string, string>).reason ?? '')
			: '';

	// A failed void keeps its sheet open with the error inside and the reason kept.
	const voidFailed = () => Object.keys(errs('void')).length > 0;
	let voidOpen = $state(voidFailed());
	$effect(() => {
		if (voidFailed()) untrack(() => (voidOpen = true));
	});
	let voiding = $state(false);
	let receiptOpen = $state(false);
</script>

<svelte:head><title>{data.payeeName}</title></svelte:head>

<p><a class="textlink" href="/expenses">&larr; Expenses</a></p>

<div class="head">
	<div class="title">
		<h1>{data.payeeName}</h1>
		<span class="dim">{data.subtitle}</span>
	</div>
	<span class="grow"></span>
	{#if data.voided}
		<a class="textlink" href="/expenses/new?from={data.id}">Copy to a new expense</a>
	{:else}
		<a class="textlink" href="/expenses/new?from={data.id}&replace=1">Correct</a>
		<button type="button" class="alt" onclick={() => (voidOpen = true)}>Void</button>
	{/if}
</div>

{#if data.saved}
	<p role="status">
		Saved. <a class="textlink" href="/expenses/new">Add another</a>
	</p>
{/if}
{#if data.voided}<p role="status"><strong>Voided: {data.voidReason}</strong></p>{/if}
{#if recosted}<p role="status">{recosted}</p>{/if}

<div class="tiles">
	<div class="tile">
		<div class="l">Total</div>
		<div class="v">{data.totalText}</div>
		{#if data.receiptTotalText}<div class="s">Receipt total {data.receiptTotalText}</div>{/if}
	</div>
	<div class="tile">
		<div class="l">Items</div>
		<div class="v">{data.itemCount}</div>
	</div>
	{#if data.tag}
		<div class="tile">
			<div class="l">For</div>
			<div class="v for">
				{#if data.tag.href}
					<a class="textlink" href={data.tag.href}>{data.tag.label}</a>
				{:else}
					{data.tag.label}
				{/if}
			</div>
		</div>
	{/if}
</div>

<div class="body" class:with-receipt={data.receipt}>
	<section class="card" aria-labelledby="lines-h">
		<h2 id="lines-h">Lines</h2>
		<table class="lines">
			<tbody>
				{#each data.lines as l (l.id)}
					<tr>
						<td>
							<div class="what">
								{#if l.kind === 'stock' && l.itemId}
									<a class="textlink" href="/inventory/{l.itemId}">{l.itemName}</a>
									{#if l.packageLabel}<span class="dim">{l.packageLabel}</span>{/if}
									{#if l.qtyText}<span class="dim">{l.qtyText}</span>{/if}
								{:else if l.kind === 'resale' && l.productId}
									<a class="textlink" href="/products/{l.productId}">{l.productName}</a>
									<span class="dim">For resale</span>
									{#if l.qtyText}<span class="dim">{l.qtyText}</span>{/if}
								{:else}
									<span>{l.description ?? l.categoryName}</span>
									<span class="dim">{l.categoryName}</span>
								{/if}
							</div>
						</td>
						<td class="amt">{l.amountText}</td>
					</tr>
				{/each}
			</tbody>
			{#if data.adjustmentText}
				<tfoot>
					<tr>
						<td>Tax and discounts</td>
						<td class="amt">{data.adjustmentText}</td>
					</tr>
				</tfoot>
			{/if}
		</table>
		{#if data.note}<p class="note">{data.note}</p>{/if}
	</section>

	{#if data.receipt}
		<section class="card" aria-labelledby="receipt-h">
			<h2 id="receipt-h">Receipt</h2>
			{#if data.receipt.inline}
				<button type="button" class="photo" onclick={() => (receiptOpen = true)}>
					<AppImage class="receipt" src={data.receipt.src} alt="Paper receipt" />
				</button>
			{:else}
				<p>
					<DownloadLink class="textlink" href={data.receipt.src} download>
						Download photo
					</DownloadLink>
				</p>
			{/if}
		</section>
	{/if}
</div>

{#if data.receipt?.inline}
	<Sheet title="Receipt" open={receiptOpen} onclose={() => (receiptOpen = false)}>
		<div class="fullsize"><AppImage src={data.receipt.src} alt="Paper receipt" /></div>
		<button type="button" class="alt" onclick={() => (receiptOpen = false)}>Close</button>
	</Sheet>
{/if}

<Sheet title="Void this expense?" open={voidOpen} onclose={() => (voidOpen = false)}>
	<form
		method="post"
		action="?/void"
		use:enhance={() => {
			voiding = true;
			return async ({ update, result }) => {
				try {
					await update({ reset: false });
					if (result.type === 'success') voidOpen = false;
				} finally {
					voiding = false;
				}
			};
		}}
	>
		<label>
			Why is it being voided?
			<input name="reason" aria-required="true" autocomplete="off" value={kept('void')} />
		</label>
		{#if errs('void').reason}<p role="alert">{errs('void').reason}</p>{/if}
		{#if errs('void').expense}<p role="alert">{errs('void').expense}</p>{/if}
		<button type="submit" disabled={voiding}>Void expense</button>
		<button type="button" class="alt" onclick={() => (voidOpen = false)}>Cancel</button>
	</form>
</Sheet>

<style>
	.head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.25rem 1rem;
	}
	.title {
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.title h1 {
		margin: 0;
	}
	.grow {
		flex: 1;
	}
	.alt {
		background: transparent;
		color: var(--accent);
		border: 1px solid var(--accent);
	}
	.dim {
		color: var(--text-dim);
		font-size: 0.85rem;
	}
	.tiles {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(7rem, 1fr));
		gap: 0.6rem;
		margin: 0.75rem 0;
	}
	.tile {
		min-width: 0;
		border: 1px solid var(--border);
		border-radius: 10px;
		padding: 0.5rem 0.75rem;
		background: var(--bg);
	}
	.tile .l,
	.tile .s {
		font-size: 0.8rem;
		color: var(--text-dim);
	}
	.tile .v {
		font-size: 1.4rem;
		font-weight: 700;
		font-variant-numeric: tabular-nums;
		overflow-wrap: anywhere;
	}
	.tile .v.for {
		font-size: 1rem;
	}
	.body {
		display: grid;
		grid-template-columns: 1fr;
		gap: 0.6rem;
		align-items: start;
	}
	.card {
		min-width: 0;
		border: 1px solid var(--border);
		border-radius: 10px;
		padding: 0.6rem 0.75rem;
		background: var(--bg);
	}
	.card h2 {
		margin: 0 0 0.4rem;
		font-size: 0.95rem;
	}
	.lines {
		width: 100%;
		border-collapse: collapse;
	}
	.lines td {
		padding: 0.3rem 0;
		border-bottom: 1px solid var(--border);
		vertical-align: middle;
	}
	.lines .what {
		display: flex;
		flex-wrap: wrap;
		gap: 0 0.75rem;
		align-items: center;
		overflow-wrap: anywhere;
	}
	.lines td.amt {
		text-align: right;
		font-weight: 700;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
		padding-left: 0.75rem;
	}
	.note {
		margin: 0.6rem 0 0;
		color: var(--text-dim);
		overflow-wrap: anywhere;
	}
	.photo {
		display: block;
		width: 100%;
		padding: 0;
		background: transparent;
	}
	.photo :global(.receipt),
	.fullsize :global(img) {
		display: block;
		max-width: 100%;
		height: auto;
		margin: 0 auto;
	}
	.fullsize :global(img) {
		margin-bottom: 0.75rem;
	}
	@media (min-width: 900px) {
		.body.with-receipt {
			grid-template-columns: 1fr 22rem;
		}
	}
</style>
