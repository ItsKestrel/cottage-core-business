<script lang="ts">
	import { enhance } from '$app/forms';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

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
</script>

<svelte:head><title>Expense</title></svelte:head>

<p><a class="textlink" href="/expenses">Back to Expenses</a></p>
{#if data.saved}
	<p role="status">
		Saved. <a class="textlink" href="/expenses/new">Add another</a>
	</p>
{/if}
<h1>{data.payeeName}</h1>

{#if data.voided}<p role="status"><strong>Voided: {data.voidReason}</strong></p>{/if}
{#if recosted}<p role="status">{recosted}</p>{/if}

<dl>
	<dt>Date</dt>
	<dd>{data.date}</dd>
	<dt>Paid</dt>
	<dd>{data.amountText}</dd>
	{#if data.tag}
		<dt>For</dt>
		<dd>
			{#if data.tag.href}
				<a class="textlink" href={data.tag.href}>{data.tag.label}</a>
			{:else}
				{data.tag.label}
			{/if}
		</dd>
	{/if}
	{#if data.paymentMethod}
		<dt>Payment method</dt>
		<dd>{data.paymentMethod}</dd>
	{/if}
	{#if data.note}
		<dt>Note</dt>
		<dd>{data.note}</dd>
	{/if}
</dl>

<h2>Lines</h2>
<ul class="lines">
	{#each data.lines as l (l.id)}
		<li>
			{#if l.kind === 'stock' && l.itemId}
				<a class="textlink" href="/inventory/{l.itemId}">{l.itemName}</a>
				{#if l.packageLabel}<span>{l.packageLabel}</span>{/if}
				{#if l.qtyText}<span>{l.qtyText}</span>{/if}
			{:else if l.kind === 'resale' && l.productId}
				<a class="textlink" href="/products/{l.productId}">{l.productName}</a>
				<span class="dim">For resale</span>
				{#if l.qtyText}<span>{l.qtyText}</span>{/if}
			{:else}
				<span>{l.description ?? l.categoryName}</span>
				<span class="dim">{l.categoryName}</span>
			{/if}
			<strong>{l.amountText}</strong>
		</li>
	{/each}
</ul>

<dl>
	{#if data.adjustmentText}
		<dt>Tax and discounts</dt>
		<dd>{data.adjustmentText}</dd>
	{/if}
	<dt>Business total</dt>
	<dd>{data.businessText}</dd>
	<dt>Personal / not business</dt>
	<dd>{data.personalText}</dd>
</dl>

{#if data.receipt}
	<h2>Receipt</h2>
	{#if data.receipt.inline}
		<img class="receipt" src={data.receipt.src} alt="Paper receipt" />
	{:else}
		<p><a class="textlink" href={data.receipt.src} download>Download photo</a></p>
	{/if}
{/if}

{#if data.voided}
	<p><a class="textlink" href="/expenses/new?from={data.id}">Copy to a new expense</a></p>
{:else}
	<p><a class="textlink" href="/expenses/new?from={data.id}&replace=1">Correct this expense</a></p>
	<details>
		<summary>Void this expense</summary>
		<form
			method="post"
			action="?/void"
			use:enhance={() =>
				async ({ update }) => {
					await update({ reset: false });
				}}
		>
			<label>
				Reason
				<input name="reason" required autocomplete="off" value={kept('void')} />
			</label>
			{#if errs('void').reason}<p role="alert">{errs('void').reason}</p>{/if}
			{#if errs('void').expense}<p role="alert">{errs('void').expense}</p>{/if}
			<button type="submit">Void</button>
		</form>
	</details>
{/if}

<style>
	.lines {
		list-style: none;
		padding: 0;
	}
	.lines li {
		display: flex;
		flex-wrap: wrap;
		gap: 0.25rem 0.75rem;
		align-items: center;
		justify-content: space-between;
		padding: 0.3rem 0;
		border-bottom: 1px solid var(--border);
		overflow-wrap: anywhere;
	}
	.receipt {
		max-width: 100%;
		height: auto;
	}
	dd {
		margin: 0 0 0.5rem;
	}
	summary {
		min-height: 44px;
		display: flex;
		align-items: center;
	}
</style>
