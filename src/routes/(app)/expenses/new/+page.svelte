<script lang="ts">
	import { enhance } from '$app/forms';
	import { onMount, tick } from 'svelte';
	import { MAX_PHOTO_BYTES, downscaleImage } from '../../../../lib/image';
	import ReceiptPicker from './ReceiptPicker.svelte';
	import TotalsCard from './TotalsCard.svelte';
	import LineEditor, {
		errorsByKey,
		fromDraft,
		isBlankLine,
		newStockLine,
		toDraft,
		type Line,
		type LineErrors
	} from './LineEditor.svelte';
	import { nameKey, type LineDraft } from './lines';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	// After a failed save, restore what was sent; otherwise start from ?from= or blank.
	// svelte-ignore state_referenced_locally
	const start = form?.values ?? data.prefill;
	// svelte-ignore state_referenced_locally
	const startLines: LineDraft[] = form?.values
		? parseLines(form.values.linesJson)
		: (data.prefill?.lines ?? []);

	function parseLines(json: string): LineDraft[] {
		try {
			const v: unknown = JSON.parse(json || '[]');
			return Array.isArray(v) ? v : [];
		} catch {
			return [];
		}
	}

	// Bound, so a date typed before the page's script loads survives hydration.
	// svelte-ignore state_referenced_locally
	let spentOn = $state(start?.spentOn || data.today);
	let amount = $state(start?.amount ?? '');
	let payee = $state(start?.payee ?? '');
	let committedPayee = $state(start?.payee ?? '');
	let categoryId = $state(start?.categoryId ?? '');
	let adjustment = $state(start?.adjustment ?? '');
	let forId = $state(start?.for ?? '');
	let lines = $state<Line[]>(startLines.map(fromDraft));
	let itemized = $state(startLines.length > 0);
	// Restored lines are keyed by their position in what was sent.
	// svelte-ignore state_referenced_locally
	let lineErrors = $state<LineErrors>(
		errorsByKey(
			form?.fields,
			startLines.map((_, i) => i)
		)
	);
	let hydrated = $state(false);
	let saving = $state(false);
	let editor = $state<HTMLElement>();
	let lineEditor = $state<ReturnType<typeof LineEditor>>();
	/** Set when the browser refuses a photo before sending it. */
	let receiptError = $state<string | null>(null);

	onMount(() => (hydrated = true));

	const v = $derived(form?.values);
	const payeeId = $derived(data.payees.find((p) => p.key === nameKey(committedPayee))?.id ?? null);
	// Untouched stock lines are left out, so an opened but unused line never blocks the save.
	const sent = $derived(itemized ? lines.filter((l) => !isBlankLine(l)) : []);
	const linesJson = $derived(JSON.stringify(sent.map(toDraft)));
	const showCategory = $derived(sent.length === 0);

	async function addItems() {
		itemized = true;
		if (lines.length === 0) lines.push(newStockLine(0));
		await tick();
		editor?.querySelector('select')?.focus();
	}

	async function scanItems() {
		itemized = true;
		await tick();
		lineEditor?.openCamera();
	}
</script>

<svelte:head><title>{data.replacing ? 'Correct expense' : 'Add expense'}</title></svelte:head>

<form
	class="page"
	method="post"
	enctype="multipart/form-data"
	use:enhance={async ({ formData, formElement, cancel }) => {
		saving = true;
		receiptError = null;
		const file = formData.get('receipt');
		if (file instanceof File && file.size > 0) {
			const photo = await downscaleImage(file);
			// Same limit as the server, checked here so a huge photo is never sent.
			if (photo.size > MAX_PHOTO_BYTES) {
				receiptError = 'Photo must be 10 MB or less';
				saving = false;
				cancel();
				await tick();
				formElement.querySelector('[role="alert"]')?.scrollIntoView({ block: 'center' });
				return;
			}
			formData.set('receipt', photo);
		}
		formData.set('linesJson', linesJson);
		const keys = sent.map((l) => l.key);
		return async ({ update, result, formElement }) => {
			// Keep everything typed (and the chosen photo) when the save is refused.
			await update({ reset: false });
			saving = false;
			lineErrors =
				result.type === 'failure'
					? errorsByKey(result.data?.fields as Record<string, string> | undefined, keys)
					: {};
			if (result.type === 'failure') {
				await tick();
				formElement.querySelector('[role="alert"]')?.scrollIntoView({ block: 'center' });
			}
		};
	}}
>
	<header class="head">
		<a class="textlink back" href="/expenses">&larr; Expenses</a>
		<h1>{data.replacing ? 'Correct expense' : 'Add expense'}</h1>
		<a class="textlink" href={data.replacing ? `/expenses/${data.replacing.id}` : '/'}>Cancel</a>
		<button type="submit" class="save" disabled={saving}>
			{saving ? 'Saving...' : 'Save expense'}
		</button>
	</header>

	{#if data.replacing}
		<div class="replacing">
			<p>
				Correcting the expense from {data.replacing.date} at {data.replacing.payeeName}. Saving
				replaces it.
			</p>
			<input type="hidden" name="replaces" value={data.replacing.id} />
			<label>
				Why is it being corrected?
				<input name="replaceReason" required autocomplete="off" value={v?.replaceReason ?? ''} />
			</label>
			{#if form?.fields?.replaceReason}<p role="alert">{form.fields.replaceReason}</p>{/if}
		</div>
	{/if}
	{#if form?.fields?.replaces}<p role="alert">{form.fields.replaces}</p>{/if}

	<div class="cols">
		<div class="left">
			<label>
				Paid to
				<input
					name="payee"
					list="payees"
					autocomplete="off"
					required
					bind:value={payee}
					onchange={() => (committedPayee = payee)}
					onblur={() => (committedPayee = payee)}
				/>
				<datalist id="payees">
					{#each data.payees as p (p.id)}<option value={p.name}></option>{/each}
				</datalist>
			</label>
			{#if form?.fields?.payee}<p role="alert">{form.fields.payee}</p>{/if}

			<div class="pair">
				<div>
					<label>
						Date
						<input
							name="spentOn"
							type="date"
							max={data.replacing?.future ? undefined : data.today}
							required
							bind:value={spentOn}
						/>
					</label>
					{#if form?.fields?.spentOn}<p role="alert">{form.fields.spentOn}</p>{/if}
				</div>
				<div>
					<label>
						Amount paid
						<input
							name="amount"
							inputmode="decimal"
							autocomplete="off"
							placeholder="0.00"
							required={showCategory}
							bind:value={amount}
						/>
					</label>
					{#if form?.fields?.amount}<p role="alert">{form.fields.amount}</p>{/if}
				</div>
			</div>

			{#if showCategory}
				<label>
					Category
					<select name="categoryId" required bind:value={categoryId}>
						<option value="" disabled>Choose a category</option>
						{#each data.categories as c (c.id)}<option value={c.id}>{c.name}</option>{/each}
					</select>
				</label>
				{#if form?.fields?.category}<p role="alert">{form.fields.category}</p>{/if}
			{:else}
				<p class="dim from-items">Category: from the items</p>
			{/if}

			{#if data.forOptions.events.length || data.forOptions.orders.length || forId}
				<label>
					For <small>(optional)</small>
					<select name="for" bind:value={forId}>
						<option value="">None</option>
						{#if data.forOptions.events.length}
							<optgroup label="Events">
								{#each data.forOptions.events as o (o.value)}
									<option value={o.value}>{o.label}</option>
								{/each}
							</optgroup>
						{/if}
						{#if data.forOptions.orders.length}
							<optgroup label="Orders">
								{#each data.forOptions.orders as o (o.value)}
									<option value={o.value}>{o.label}</option>
								{/each}
							</optgroup>
						{/if}
					</select>
				</label>
				{#if form?.fields?.eventId ?? form?.fields?.orderId}
					<p role="alert">{form?.fields?.eventId ?? form?.fields?.orderId}</p>
				{/if}
			{/if}

			<details
				open={!!(
					start?.paymentMethod ||
					start?.note ||
					form?.fields?.paymentMethod ||
					form?.fields?.note
				)}
			>
				<summary>More</summary>
				<label>
					Payment method
					<input
						name="paymentMethod"
						list="payment-methods"
						autocomplete="off"
						value={v?.paymentMethod ?? data.prefill?.paymentMethod ?? ''}
					/>
					<datalist id="payment-methods">
						{#each data.paymentMethods as m (m)}<option value={m}></option>{/each}
					</datalist>
				</label>
				{#if form?.fields?.paymentMethod}<p role="alert">{form.fields.paymentMethod}</p>{/if}
				<label>
					Note
					<textarea name="note" rows="2" value={v?.note ?? data.prefill?.note ?? ''}></textarea>
				</label>
				{#if form?.fields?.note}<p role="alert">{form.fields.note}</p>{/if}
			</details>

			<ReceiptPicker error={receiptError ?? form?.fields?.receipt ?? null} />
		</div>

		<div class="right">
			<input type="hidden" name="linesJson" value={linesJson} />
			{#if form?.fields?.lines}<p role="alert">{form.fields.lines}</p>{/if}

			{#if itemized}
				<section class="items" bind:this={editor} aria-label="Items from this purchase">
					<h2>Items from this purchase</h2>
					<LineEditor
						bind:this={lineEditor}
						bind:lines
						bind:lineErrors
						{payeeId}
						items={data.items}
						products={data.products}
						packages={data.packages}
						categories={data.categories}
						prices={data.prices}
						barcodes={data.barcodes}
						lookupEnabled={data.lookupEnabled}
					/>
				</section>
				<TotalsCard
					{lines}
					bind:adjustment
					{amount}
					currency={data.currency}
					fields={form?.fields}
				/>
			{:else if hydrated}
				<!-- Needs the page's script, so it only appears once that has loaded. -->
				<div class="start-items">
					<button type="button" class="alt" onclick={addItems}>Add items from this purchase</button>
					<button type="button" class="alt" onclick={scanItems}>Scan items</button>
				</div>
			{/if}
		</div>
	</div>
</form>

<style>
	form {
		max-width: 32rem;
		padding-bottom: 5rem;
	}
	form input:not([type='hidden']),
	form select,
	form textarea {
		width: 100%;
		max-width: 100%;
	}
	.head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.25rem 1rem;
		margin-bottom: 0.5rem;
	}
	.head h1 {
		order: 2;
		flex: 1 0 100%;
		margin: 0;
	}
	.back {
		order: 1;
		margin-right: auto;
	}
	.head .textlink:not(.back) {
		order: 1;
	}
	.save {
		order: 3;
	}
	/* Phone: the one submit button sticks to the bottom of the screen. */
	.save {
		position: fixed;
		z-index: 10;
		left: 1rem;
		right: 1rem;
		bottom: calc(0.75rem + env(safe-area-inset-bottom));
		min-height: 44px;
		box-shadow: 0 2px 10px rgb(0 0 0 / 0.25);
	}
	.pair {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 0 0.75rem;
	}
	.pair > * {
		min-width: 0;
	}
	small,
	.dim {
		color: var(--text-dim);
	}
	summary {
		padding: 0.7rem 0;
		cursor: pointer;
	}
	details {
		margin-bottom: 0.75rem;
	}
	[role='alert'] {
		margin: -0.5rem 0 0.75rem;
	}
	h2 {
		font-size: 1rem;
		margin: 0.5rem 0;
	}
	.replacing {
		margin-bottom: 0.75rem;
		padding: 0.75rem;
		border-radius: 6px;
		background: var(--accent-soft);
	}
	.replacing p:first-child {
		margin-top: 0;
	}
	.from-items {
		margin: 0 0 0.75rem;
	}
	.alt {
		width: 100%;
		margin-bottom: 0.75rem;
		background: var(--accent-soft);
		color: var(--text);
	}
	.start-items {
		display: grid;
		grid-template-columns: 1fr auto;
		gap: 0.5rem;
	}
	.start-items .alt {
		width: auto;
	}
	@media (min-width: 900px) {
		form {
			max-width: 70rem;
		}
		.cols {
			display: grid;
			grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
			gap: 0 1.5rem;
			align-items: start;
		}
		.head h1 {
			order: 0;
			flex: 1;
			margin: 0;
		}
		.head {
			flex-wrap: nowrap;
		}
		.back {
			margin-right: 0;
		}
		.head .textlink:not(.back) {
			order: 3;
		}
		.save {
			position: static;
			order: 4;
			box-shadow: none;
		}
		form {
			padding-bottom: 0;
		}
	}
</style>
