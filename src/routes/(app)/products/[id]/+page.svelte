<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import PhotoField from '../../../../lib/components/PhotoField.svelte';
	import ProductForm from '../ProductForm.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	const v = $derived(form && 'values' in form ? form.values : undefined);
	const stockForm = $derived(form && 'stock' in form ? form : undefined);
	const errs = (which: string) =>
		(stockForm?.stock === which && 'fields' in stockForm ? stockForm.fields : {}) as Record<
			string,
			string
		>;
	const saved = (which: string) => !!(stockForm?.stock === which && 'saved' in stockForm);

	let freezeQty = $state('');
	let thawQty = $state('');
	let addQty = $state('');
	let addCost = $state('');
	let addFrozen = $state(false);
	let addDate = $state('');
	// The count starts from what the app thinks is there.
	// svelte-ignore state_referenced_locally
	let countFresh = $state(data.count.fresh);
	// svelte-ignore state_referenced_locally
	let countFrozen = $state(data.count.frozen);
	/** The stock form whose post is in flight; its buttons are disabled so a double tap posts once. */
	let pending = $state<string | null>(null);
	const track =
		(name: string, done?: () => void): SubmitFunction =>
		() => {
			pending = name;
			return async ({ update, result }) => {
				try {
					await update({ reset: false });
					if (result.type === 'success') done?.();
				} finally {
					pending = null;
				}
			};
		};
</script>

<svelte:head><title>{data.product.name}</title></svelte:head>

<p><a class="textlink" href="/products">Back to Products</a></p>
<div class="head">
	<h1>{data.product.name}</h1>
	{#if data.product.archived}<span class="badge">Archived</span>{/if}
</div>

<section aria-labelledby="cost-h">
	<h2 id="cost-h">Cost and margin</h2>
	{#if data.costText}
		<p>
			Cost per pack: {data.costText}{#if data.costIncomplete}
				<span class="badge">Cost incomplete</span>{/if}
		</p>
		{#if data.marginText !== null}
			<p>
				Margin: {data.marginText}{#if data.marginPercentText}
					({data.marginPercentText}){/if}
				{#if data.lowMargin}<span class="badge">Low margin</span>{/if}
			</p>
		{/if}
	{:else}
		<p>No cost yet - add contents, or it comes from what you stock</p>
	{/if}
</section>

<section aria-labelledby="stock-h">
	<h2 id="stock-h">Stock</h2>
	<p class="summary">
		{data.stock.summary}{#if data.needsCount}
			<span class="badge">Needs a count</span>{/if}
	</p>
	{#if data.needsCount}
		<form
			method="post"
			action="?/counted"
			use:enhance={track('counted', () => {
				countFresh = data.count.fresh;
				countFrozen = data.count.frozen;
			})}
		>
			<p class="dim">Stock went below zero. Count what you have and enter it here.</p>
			<div class="pair">
				<label>
					Fresh
					<input name="fresh" inputmode="numeric" required bind:value={countFresh} />
				</label>
				<label>
					Frozen
					<input name="frozen" inputmode="numeric" required bind:value={countFrozen} />
				</label>
			</div>
			{#if errs('counted').fresh}<p role="alert">{errs('counted').fresh}</p>{/if}
			{#if errs('counted').frozen}<p role="alert">{errs('counted').frozen}</p>{/if}
			<button type="submit" disabled={pending !== null}>Counted</button>
		</form>
	{/if}

	<div class="pair">
		<form method="post" action="?/freeze" use:enhance={track('freeze', () => (freezeQty = ''))}>
			<h3>Freeze</h3>
			<label>
				Quantity
				<input name="qty" inputmode="numeric" required bind:value={freezeQty} />
			</label>
			{#if errs('freeze').qty}<p role="alert">{errs('freeze').qty}</p>{/if}
			<button type="submit" disabled={pending !== null}>Freeze</button>
			{#if saved('freeze')}<span role="status">Frozen.</span>{/if}
		</form>
		<form method="post" action="?/thaw" use:enhance={track('thaw', () => (thawQty = ''))}>
			<h3>Thaw</h3>
			<label>
				Quantity
				<input name="qty" inputmode="numeric" required bind:value={thawQty} />
			</label>
			{#if errs('thaw').qty}<p role="alert">{errs('thaw').qty}</p>{/if}
			<button type="submit" disabled={pending !== null}>Thaw</button>
			{#if saved('thaw')}<span role="status">Thawed.</span>{/if}
		</form>
	</div>

	<form
		method="post"
		action="?/addStock"
		use:enhance={track('addStock', () => {
			addQty = '';
			addCost = '';
			addFrozen = false;
			addDate = '';
		})}
	>
		<h3>Add stock by hand</h3>
		<label>
			Quantity
			<input name="qty" inputmode="numeric" required bind:value={addQty} />
		</label>
		{#if errs('addStock').qty}<p role="alert">{errs('addStock').qty}</p>{/if}
		<label>
			Cost each
			<input name="cost" inputmode="decimal" required bind:value={addCost} />
		</label>
		{#if errs('addStock').unitCost}<p role="alert">{errs('addStock').unitCost}</p>{/if}
		<label class="check">
			<input name="frozen" type="checkbox" bind:checked={addFrozen} />
			Frozen
		</label>
		<label>
			Date <small>(optional, default today)</small>
			<input name="date" type="date" bind:value={addDate} />
		</label>
		{#if errs('addStock').occurredAt}<p role="alert">{errs('addStock').occurredAt}</p>{/if}
		{#if errs('addStock').product}<p role="alert">{errs('addStock').product}</p>{/if}
		<button type="submit" disabled={pending !== null}>Add stock</button>
		{#if saved('addStock')}<span role="status">Stock added.</span>{/if}
	</form>

	{#if data.stock.history.length > 0}
		<h3>History</h3>
		{#if errs('voidMove').reason}<p role="alert">{errs('voidMove').reason}</p>{/if}
		{#if errs('voidMove').movement}<p role="alert">{errs('voidMove').movement}</p>{/if}
		{#if saved('voidMove')}<p role="status">Entry voided.</p>{/if}
		<ul class="history">
			{#each data.stock.history as h (h.id)}
				<li>
					{h.text}
					{#if h.voidable}
						<details>
							<summary>Void...</summary>
							<form method="post" action="?/voidMove" use:enhance={track('voidMove')}>
								<input type="hidden" name="id" value={h.id} />
								<label>
									Reason
									<input name="reason" required autocomplete="off" />
								</label>
								<button type="submit" disabled={pending !== null}>Void entry</button>
							</form>
						</details>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}
</section>

<h2>Details</h2>
<ProductForm
	start={{
		name: v?.name ?? data.product.name,
		price: v?.price ?? data.product.priceInput,
		taxable: v ? v.taxable : data.product.taxable,
		forSale: v ? v.forSale : data.product.forSale,
		sortOrder: v?.sortOrder ?? data.product.sortOrder,
		color: v?.color ?? data.product.color,
		lines: v?.lines ?? data.lines
	}}
	colors={data.colors}
	contentChoices={data.contentChoices}
	packagingChoices={data.packagingChoices}
	fields={form && 'fields' in form && !('stock' in form) ? form.fields : undefined}
	action="?/save"
	submitLabel="Save"
	saved={!!(form && 'ok' in form && form.ok)}
/>

<PhotoField
	src={data.product.hasPhoto ? `/products/${data.product.id}/photo` : null}
	alt="Photo of {data.product.name}"
	error={form && 'photoError' in form ? form.photoError : null}
/>

<div class="actions">
	{#if data.product.archived}
		<form method="post" action="?/restore" use:enhance>
			<button type="submit" class="alt">Restore</button>
		</form>
	{:else}
		<form method="post" action="?/archive" use:enhance>
			<button type="submit" class="alt">Archive</button>
		</form>
	{/if}
</div>

<style>
	.summary {
		font-weight: 700;
	}
	.pair {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr));
		gap: 0 1rem;
	}
	.check {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		min-height: 44px;
	}
	.history {
		margin: 0;
		padding-left: 1.1rem;
	}
	.history summary {
		display: flex;
		align-items: center;
		min-height: 44px;
		cursor: pointer;
	}
	.head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem 1rem;
	}
	.actions {
		margin-top: 1.5rem;
	}
	.badge {
		margin-left: 0.25rem;
		font-size: 0.8rem;
		font-weight: 700;
		padding: 0.1rem 0.5rem;
		border-radius: 999px;
		border: 1px solid var(--warn);
		color: var(--warn);
	}
</style>
