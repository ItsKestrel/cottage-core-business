<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import { onMount } from 'svelte';
	import { discountText } from '../../../../lib/discount-text';
	import DiscountRow from './DiscountRow.svelte';
	import PaymentRow from './PaymentRow.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	let hydrated = $state(false);
	let offline = $state<'ready' | 'unavailable' | null>(null);
	onMount(() => {
		hydrated = true;
		offline = isSecureContext && 'serviceWorker' in navigator ? 'ready' : 'unavailable';
	});

	// One post at a time: every button is disabled while one is in flight.
	let posting = $state(false);
	const run =
		(reset: boolean, onOk?: () => void): SubmitFunction =>
		() => {
			posting = true;
			return async ({ result, update }) => {
				try {
					if (result.type === 'success') onOk?.();
					await update({ reset });
				} finally {
					posting = false;
				}
			};
		};
	const keep = run(false);
	const plain = run(true);

	// svelte-ignore state_referenced_locally
	let payLabel = $state(form?.action === 'addPayment' ? (form.values?.label ?? '') : '');
	let payCash = $state(false);
	// svelte-ignore state_referenced_locally
	let discLabel = $state(form?.action === 'addDiscount' ? (form.values?.label ?? '') : '');
	// svelte-ignore state_referenced_locally
	let discAmount = $state(form?.action === 'addDiscount' ? (form.values?.amount ?? '') : '');
	const addPay = run(true, () => {
		payLabel = '';
		payCash = false;
	});
	const addDisc = run(true, () => {
		discLabel = '';
		discAmount = '';
	});

	const errorFor = (action: string, id: string | null, field: string) =>
		form?.action === action && (form?.id ?? null) === id ? form.fields?.[field] : undefined;
	const failed = (action: string, id: string) =>
		form?.action === action && form?.id === id ? form.values : undefined;
	const show = (d: { kind: 'percent' | 'amount'; value: number }) =>
		discountText(
			d.kind === 'percent' ? { kind: 'percent', bps: d.value } : { kind: 'amount', cents: d.value }
		);
</script>

<svelte:head><title>Payment types and discounts</title></svelte:head>

<p><a class="textlink" href="/settings">Back to Settings</a></p>
<h1>Payment types</h1>

{#if offline}
	<p class="dim" data-testid="offline-status">
		Offline selling:
		{offline === 'ready'
			? 'Ready on this device'
			: 'Not available at this address - it needs HTTPS (see the README).'}
	</p>
{/if}

<ul class="list">
	{#each data.payments as p, i (p.id)}
		<PaymentRow
			payment={p}
			first={i === 0}
			last={i === data.payments.length - 1}
			{posting}
			{keep}
			{plain}
			{hydrated}
			error={errorFor('renamePayment', p.id, 'label')}
			archiveError={errorFor('archivePayment', p.id, 'paymentType')}
			fallback={failed('renamePayment', p.id)}
		/>
	{/each}
</ul>

<h2>Add a payment type</h2>
<form method="post" action="?/addPayment" use:enhance={addPay}>
	{#if !hydrated}<button type="submit" class="guard" disabled tabindex="-1" aria-hidden="true"
		></button>{/if}
	<label>
		Name
		<input name="label" required maxlength="40" bind:value={payLabel} />
	</label>
	<label class="check">
		<input type="checkbox" name="isCash" bind:checked={payCash} />
		Cash
	</label>
	{#if form?.action === 'addPayment' && form.fields?.label}<p role="alert">
			{form.fields.label}
		</p>{/if}
	<button type="submit" disabled={posting}>Add</button>
</form>

{#if data.archivedPayments.length}
	<details>
		<summary class="textlink">Archived payment types ({data.archivedPayments.length})</summary>
		<ul class="list">
			{#each data.archivedPayments as p (p.id)}
				<li>
					<span>{p.label}</span>
					<form method="post" action="?/restorePayment" use:enhance={plain}>
						<input type="hidden" name="id" value={p.id} />
						<button type="submit" class="secondary" disabled={posting}>Restore {p.label}</button>
					</form>
					{#if errorFor('restorePayment', p.id, 'label')}
						<p role="alert">{errorFor('restorePayment', p.id, 'label')}</p>
					{/if}
				</li>
			{/each}
		</ul>
	</details>
{/if}

<h1>Saved discounts</h1>
<p class="dim">Type a percent like 10% or an amount like $2.00.</p>

<ul class="list">
	{#each data.discounts as d, i (d.id)}
		<DiscountRow
			discount={d}
			amountText={show(d)}
			first={i === 0}
			last={i === data.discounts.length - 1}
			{posting}
			{keep}
			{plain}
			{hydrated}
			errors={[
				errorFor('editDiscount', d.id, 'amount'),
				errorFor('editDiscount', d.id, 'label'),
				errorFor('archiveDiscount', d.id, 'discount')
			]}
			fallback={failed('editDiscount', d.id)}
		/>
	{/each}
</ul>

<h2>Add a saved discount</h2>
<form method="post" action="?/addDiscount" use:enhance={addDisc}>
	{#if !hydrated}<button type="submit" class="guard" disabled tabindex="-1" aria-hidden="true"
		></button>{/if}
	<label>
		Name
		<input name="label" required maxlength="40" bind:value={discLabel} />
	</label>
	{#if form?.action === 'addDiscount' && form.fields?.label}<p role="alert">
			{form.fields.label}
		</p>{/if}
	<label>
		Amount (10% or $2.00)
		<input name="amount" required inputmode="decimal" bind:value={discAmount} />
	</label>
	{#if form?.action === 'addDiscount' && form.fields?.amount}<p role="alert">
			{form.fields.amount}
		</p>{/if}
	<button type="submit" disabled={posting}>Add</button>
</form>

{#if data.archivedDiscounts.length}
	<details>
		<summary class="textlink">Archived discounts ({data.archivedDiscounts.length})</summary>
		<ul class="list">
			{#each data.archivedDiscounts as d (d.id)}
				<li>
					<span>{d.label} · {show(d)}</span>
					<form method="post" action="?/restoreDiscount" use:enhance={plain}>
						<input type="hidden" name="id" value={d.id} />
						<button type="submit" class="secondary" disabled={posting}>Restore {d.label}</button>
					</form>
					{#if errorFor('restoreDiscount', d.id, 'label')}
						<p role="alert">{errorFor('restoreDiscount', d.id, 'label')}</p>
					{/if}
				</li>
			{/each}
		</ul>
	</details>
{/if}

<style>
	.list {
		list-style: none;
		padding: 0;
	}
	.list li {
		padding: 0.5rem 0;
		border-bottom: 1px solid var(--border);
	}
	.check {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		min-height: 44px;
	}
	.guard {
		display: none;
	}
	.dim {
		color: var(--text-dim);
		margin: 0.25rem 0;
	}
	.secondary {
		background: var(--surface-alt);
		color: var(--text);
		border: 1px solid var(--border);
	}
	summary {
		cursor: pointer;
	}
</style>
