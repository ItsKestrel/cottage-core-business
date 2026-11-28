<script lang="ts">
	import { enhance } from '$app/forms';
	import { onMount, tick } from 'svelte';
	import { MAX_PHOTO_BYTES, downscaleImage } from '../../../../lib/image';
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

<svelte:head><title>Add expense</title></svelte:head>

<h1>Add expense</h1>

<form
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

	<label>
		Amount
		<input
			name="amount"
			inputmode="decimal"
			autocomplete="off"
			placeholder="0.00"
			required
			bind:value={amount}
		/>
	</label>
	{#if form?.fields?.amount}<p role="alert">{form.fields.amount}</p>{/if}

	{#if showCategory}
		<label>
			Category
			<select name="categoryId" required bind:value={categoryId}>
				<option value="" disabled>Choose a category</option>
				{#each data.categories as c (c.id)}<option value={c.id}>{c.name}</option>{/each}
			</select>
		</label>
		{#if form?.fields?.category}<p role="alert">{form.fields.category}</p>{/if}
	{/if}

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

	<details open={!!(start?.paymentMethod || start?.note)}>
		<summary>More details</summary>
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
		<label>
			Note
			<textarea name="note" rows="2" value={v?.note ?? data.prefill?.note ?? ''}></textarea>
		</label>
	</details>

	<label>
		Receipt photo <small>(optional)</small>
		<input name="receipt" type="file" accept="image/*" />
	</label>
	{#if receiptError ?? form?.fields?.receipt}
		<p role="alert">{receiptError ?? form?.fields?.receipt}</p>
	{/if}

	<input type="hidden" name="linesJson" value={linesJson} />
	{#if form?.fields?.lines}<p role="alert">{form.fields.lines}</p>{/if}

	{#if itemized}
		<section class="items" bind:this={editor} aria-label="Items from this purchase">
			<h2>Items from this purchase</h2>
			<LineEditor
				bind:this={lineEditor}
				bind:lines
				bind:adjustment
				bind:lineErrors
				{amount}
				{payeeId}
				items={data.items}
				products={data.products}
				packages={data.packages}
				categories={data.categories}
				prices={data.prices}
				barcodes={data.barcodes}
				lookupEnabled={data.lookupEnabled}
				currency={data.currency}
				fields={form?.fields}
			/>
		</section>
	{:else if hydrated}
		<!-- Needs the page's script, so it only appears once that has loaded. -->
		<div class="start-items">
			<button type="button" class="alt" onclick={addItems}>Add items from this purchase</button>
			<button type="button" class="alt" onclick={scanItems}>Scan items</button>
		</div>
	{/if}

	<div class="submit">
		<button type="submit" disabled={saving}>{saving ? 'Saving...' : 'Save expense'}</button>
		<a class="textlink" href={data.replacing ? `/expenses/${data.replacing.id}` : '/'}>Cancel</a>
	</div>
</form>

<style>
	form {
		max-width: 32rem;
	}
	form input:not([type='hidden']),
	form select,
	form textarea {
		width: 100%;
		max-width: 100%;
	}
	input[type='file'] {
		min-height: 44px;
		padding: 0.5rem 0;
		border: 0;
	}
	input[type='file']::file-selector-button {
		min-height: 44px;
		margin-right: 0.75rem;
		padding: 0 1rem;
		border: 1px solid var(--border);
		border-radius: 6px;
		background: var(--surface-alt);
		color: var(--text);
		font: inherit;
	}
	small {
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
	.submit {
		display: flex;
		align-items: center;
		gap: 1rem;
		margin-top: 0.5rem;
	}
	.submit button {
		flex: 1;
	}
</style>
