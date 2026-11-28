<script lang="ts">
	import { enhance } from '$app/forms';
	import EventForm from '../EventForm.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	let archiving = $state(false);
	let recording = $state(false);
	const saveForm = $derived(form && ('values' in form || 'success' in form) ? form : null);
	const boothError = $derived(form && 'boothFeeError' in form ? form.boothFeeError : null);
</script>

<svelte:head><title>Edit event</title></svelte:head>

<p><a class="textlink" href="/events">Back to Events</a></p>
<h1>Edit event</h1>

{#if data.boothFee?.recorded}
	<p class="booth"><a class="textlink" href={data.boothFee.href}>Booth fee recorded</a></p>
{:else if data.boothFee}
	<form
		class="booth"
		method="post"
		action="?/boothFee"
		use:enhance={() => {
			recording = true;
			return async ({ update }) => {
				try {
					await update({ reset: false });
				} finally {
					recording = false;
				}
			};
		}}
	>
		<button type="submit" class="secondary" disabled={recording}>
			Record booth fee ({data.boothFee.text}) as an expense
		</button>
	</form>
{/if}
{#if boothError}<p role="alert">{boothError}</p>{/if}

<EventForm
	action="?/save"
	values={{
		...data.values,
		...(saveForm && 'values' in saveForm ? saveForm.values : {})
	}}
	fields={saveForm && 'fields' in saveForm ? saveForm.fields : undefined}
	submitLabel="Save"
	saved={!!saveForm && 'success' in saveForm && saveForm.success === true}
/>

<section class="summary" aria-labelledby="summary-h">
	<h2 id="summary-h">Summary</h2>
	<dl>
		<dt>Sales</dt>
		<dd>
			{data.summary.salesText}{#if data.summary.discountText}
				<span class="dim">(after {data.summary.discountText} discounts)</span>{/if}
		</dd>
		<dt>Tax collected</dt>
		<dd>{data.summary.taxText}</dd>
		<dt>Cost of goods sold</dt>
		<dd>
			{data.summary.cogsText}{#if data.summary.costsMissing}
				<span class="dim">(some costs missing)</span>{/if}
		</dd>
		<dt>Giveaways at cost</dt>
		<dd>{data.summary.giveawayText}</dd>
		<dt>Tossed at cost</dt>
		<dd>{data.summary.tossedText}</dd>
		<dt>Booth fee</dt>
		<dd>
			{#if data.summary.boothFee.recorded}
				{data.summary.boothFee.text}
				<a class="textlink" href={data.summary.boothFee.href}>recorded</a>
			{:else}
				<span class="dim">
					{data.summary.boothFee.text ? `${data.summary.boothFee.text} ` : ''}not recorded
				</span>
			{/if}
		</dd>
		<dt>Other expenses</dt>
		<dd>{data.summary.otherText}</dd>
		<dt class="total">Event profit</dt>
		<dd class="total">{data.summary.profitText}</dd>
	</dl>
	<p class="dim">Event profit is not cash Net</p>
</section>

<form
	method="post"
	action="?/archive"
	use:enhance={() => {
		archiving = true;
		return async ({ update }) => {
			try {
				await update();
			} finally {
				archiving = false;
			}
		};
	}}
>
	<button type="submit" class="secondary" disabled={archiving}>Archive event</button>
</form>

<style>
	.booth {
		margin: 0 0 1rem;
	}
	.summary {
		border: 1px solid var(--border);
		border-radius: 10px;
		padding: 0.6rem 0.75rem;
		margin: 1rem 0;
	}
	.summary h2 {
		margin: 0 0 0.4rem;
		font-size: 0.95rem;
	}
	.summary dl {
		display: grid;
		grid-template-columns: 1fr auto;
		gap: 0.3rem 0.75rem;
		margin: 0;
	}
	.summary dt,
	.summary dd {
		margin: 0;
	}
	.summary dd {
		text-align: right;
		font-variant-numeric: tabular-nums;
	}
	.summary .total {
		font-weight: 700;
		border-top: 1px solid var(--border);
		padding-top: 0.3rem;
	}
	.dim {
		color: var(--text-dim);
		font-size: 0.85rem;
		margin: 0.4rem 0 0;
	}
	dd .dim {
		margin: 0;
	}
</style>
