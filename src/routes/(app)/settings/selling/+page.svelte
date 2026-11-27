<script lang="ts">
	import { enhance } from '$app/forms';
	import { discountText } from '../../../../lib/discount-text';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const errorFor = (action: string, id: string | null, field: string) =>
		form?.action === action && (form?.id ?? null) === id ? form.fields?.[field] : undefined;
	const keepValues = () => {
		return ({ update }: { update: (o: { reset: boolean }) => Promise<void> }) =>
			update({ reset: false });
	};
	const show = (d: { kind: 'percent' | 'amount'; value: number }) =>
		discountText(
			d.kind === 'percent' ? { kind: 'percent', bps: d.value } : { kind: 'amount', cents: d.value }
		);
	const typed = (action: string, id: string | null, field: string, saved: string) =>
		form?.action === action && (form?.id ?? null) === id ? (form.values?.[field] ?? saved) : saved;
</script>

<svelte:head><title>Payment types and discounts</title></svelte:head>

<p><a class="textlink" href="/settings">Back to Settings</a></p>
<h1>Payment types</h1>

<ul class="list">
	{#each data.payments as p, i (p.id)}
		<li>
			<form method="post" action="?/renamePayment" use:enhance={keepValues} class="row">
				<input type="hidden" name="id" value={p.id} />
				<label class="grow">
					<span class="sr">Name of {p.label}</span>
					<input
						name="label"
						required
						maxlength="40"
						value={typed('renamePayment', p.id, 'label', p.label)}
					/>
				</label>
				<label class="check">
					<input type="checkbox" name="isCash" checked={p.isCash} />
					Cash
				</label>
				<button type="submit">Save</button>
			</form>
			{#if errorFor('renamePayment', p.id, 'label')}
				<p role="alert">{errorFor('renamePayment', p.id, 'label')}</p>
			{/if}
			<div class="row">
				<form method="post" action="?/movePayment" use:enhance>
					<input type="hidden" name="id" value={p.id} />
					<input type="hidden" name="dir" value="up" />
					<button type="submit" class="secondary" disabled={i === 0}>Move {p.label} up</button>
				</form>
				<form method="post" action="?/movePayment" use:enhance>
					<input type="hidden" name="id" value={p.id} />
					<input type="hidden" name="dir" value="down" />
					<button type="submit" class="secondary" disabled={i === data.payments.length - 1}>
						Move {p.label} down
					</button>
				</form>
				<form method="post" action="?/archivePayment" use:enhance>
					<input type="hidden" name="id" value={p.id} />
					<button type="submit" class="secondary">Archive {p.label}</button>
				</form>
			</div>
			{#if errorFor('archivePayment', p.id, 'paymentType')}
				<p role="alert">{errorFor('archivePayment', p.id, 'paymentType')}</p>
			{/if}
		</li>
	{/each}
</ul>

<h2>Add a payment type</h2>
<form method="post" action="?/addPayment" use:enhance>
	<label>
		Name
		<input
			name="label"
			required
			maxlength="40"
			value={form?.action === 'addPayment' ? (form.values?.label ?? '') : ''}
		/>
	</label>
	<label class="check">
		<input type="checkbox" name="isCash" />
		Cash
	</label>
	{#if form?.action === 'addPayment' && form.fields?.label}<p role="alert">
			{form.fields.label}
		</p>{/if}
	<button type="submit">Add</button>
</form>

{#if data.archivedPayments.length}
	<details>
		<summary class="textlink">Archived payment types ({data.archivedPayments.length})</summary>
		<ul class="list">
			{#each data.archivedPayments as p (p.id)}
				<li>
					<span>{p.label}</span>
					<form method="post" action="?/restorePayment" use:enhance>
						<input type="hidden" name="id" value={p.id} />
						<button type="submit" class="secondary">Restore {p.label}</button>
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
		<li>
			<form method="post" action="?/editDiscount" use:enhance={keepValues} class="row">
				<input type="hidden" name="id" value={d.id} />
				<label class="grow">
					<span class="sr">Name of {d.label}</span>
					<input
						name="label"
						required
						maxlength="40"
						value={typed('editDiscount', d.id, 'label', d.label)}
					/>
				</label>
				<label class="amt">
					<span class="sr">Amount of {d.label}</span>
					<input
						name="amount"
						required
						inputmode="decimal"
						value={typed('editDiscount', d.id, 'amount', show(d))}
					/>
				</label>
				<button type="submit">Save</button>
			</form>
			{#if errorFor('editDiscount', d.id, 'amount')}
				<p role="alert">{errorFor('editDiscount', d.id, 'amount')}</p>
			{/if}
			{#if errorFor('editDiscount', d.id, 'label')}
				<p role="alert">{errorFor('editDiscount', d.id, 'label')}</p>
			{/if}
			<div class="row">
				<form method="post" action="?/moveDiscount" use:enhance>
					<input type="hidden" name="id" value={d.id} />
					<input type="hidden" name="dir" value="up" />
					<button type="submit" class="secondary" disabled={i === 0}>Move {d.label} up</button>
				</form>
				<form method="post" action="?/moveDiscount" use:enhance>
					<input type="hidden" name="id" value={d.id} />
					<input type="hidden" name="dir" value="down" />
					<button type="submit" class="secondary" disabled={i === data.discounts.length - 1}>
						Move {d.label} down
					</button>
				</form>
				<form method="post" action="?/archiveDiscount" use:enhance>
					<input type="hidden" name="id" value={d.id} />
					<button type="submit" class="secondary">Archive {d.label}</button>
				</form>
			</div>
		</li>
	{/each}
</ul>

<h2>Add a saved discount</h2>
<form method="post" action="?/addDiscount" use:enhance>
	<label>
		Name
		<input
			name="label"
			required
			maxlength="40"
			value={form?.action === 'addDiscount' ? (form.values?.label ?? '') : ''}
		/>
	</label>
	{#if form?.action === 'addDiscount' && form.fields?.label}<p role="alert">
			{form.fields.label}
		</p>{/if}
	<label>
		Amount (10% or $2.00)
		<input
			name="amount"
			required
			inputmode="decimal"
			value={form?.action === 'addDiscount' ? (form.values?.amount ?? '') : ''}
		/>
	</label>
	{#if form?.action === 'addDiscount' && form.fields?.amount}<p role="alert">
			{form.fields.amount}
		</p>{/if}
	<button type="submit">Add</button>
</form>

{#if data.archivedDiscounts.length}
	<details>
		<summary class="textlink">Archived discounts ({data.archivedDiscounts.length})</summary>
		<ul class="list">
			{#each data.archivedDiscounts as d (d.id)}
				<li>
					<span>{d.label} · {show(d)}</span>
					<form method="post" action="?/restoreDiscount" use:enhance>
						<input type="hidden" name="id" value={d.id} />
						<button type="submit" class="secondary">Restore {d.label}</button>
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
	.row {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		align-items: flex-end;
		margin-top: 0.25rem;
	}
	.row label {
		margin: 0;
	}
	.grow {
		flex: 1 1 8rem;
	}
	.amt {
		flex: 0 1 7rem;
	}
	.row input:not([type='hidden']):not([type='checkbox']) {
		width: 100%;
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
	.sr {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
	}
	summary {
		cursor: pointer;
	}
</style>
