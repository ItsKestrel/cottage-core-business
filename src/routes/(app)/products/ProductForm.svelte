<script lang="ts">
	import AppImage from '../../../lib/components/AppImage.svelte';
	import PickPhoto from '../../../lib/components/PickPhoto.svelte';
	import { platform } from '../../../lib/impl/platform';
	import { onMount } from 'svelte';
	import { enhance } from '../../../lib/backend/enhance';
	import { parseAmount } from '../../../lib/amount';
	import { MAX_PHOTO_BYTES, downscaleImage } from '../../../lib/image';
	import { formatMoney, parseMoney } from '../../../lib/money';
	import { packCost, type CostLine } from '../../../lib/product-cost';
	import type { LineChoice } from '../../../lib/core/products/contents';
	import type { UnitId } from '../../../lib/units';
	import ProductLinesEditor from './ProductLinesEditor.svelte';

	type Start = {
		name: string;
		price: string;
		taxable: boolean;
		forSale: boolean;
		sortOrder: string;
		color: string;
		lines: {
			key: string;
			kind: 'content' | 'packaging';
			itemId: string;
			amount: string;
			unit: string;
		}[];
	};
	type Choices = LineChoice[];
	let {
		start,
		colors,
		contentChoices,
		packagingChoices,
		fields,
		action = undefined,
		submitLabel,
		cancelHref = undefined,
		stockAvgCents,
		photoSrc,
		currency = 'USD'
	}: {
		start: Start;
		colors: { id: string; label: string; hex: string }[];
		contentChoices: Choices;
		packagingChoices: Choices;
		fields?: Record<string, string>;
		action?: string;
		submitLabel: string;
		cancelHref?: string;
		/** What the product costs from stock when it has no contents; null when unknown. */
		stockAvgCents: number | null;
		photoSrc: string | null;
		currency?: string;
	} = $props();

	// svelte-ignore state_referenced_locally
	let name = $state(start.name);
	// svelte-ignore state_referenced_locally
	let price = $state(start.price);
	// svelte-ignore state_referenced_locally
	let taxable = $state(start.taxable);
	// svelte-ignore state_referenced_locally
	let forSale = $state(start.forSale);
	// svelte-ignore state_referenced_locally
	let sortOrder = $state(start.sortOrder);
	// svelte-ignore state_referenced_locally
	let color = $state(start.color);
	// svelte-ignore state_referenced_locally
	let lines = $state(start.lines.map((l) => ({ ...l })));
	// svelte-ignore state_referenced_locally
	let moreOpen = $state(hasMoreError(fields));
	// Forms post through script, so a test (or a very fast finger) waits for it to be live.
	let hydrated = $state(false);
	onMount(() => (hydrated = true));

	function hasMoreError(f: Record<string, string> | undefined) {
		return !!(f?.taxable || f?.forSale || f?.sortOrder || f?.color);
	}
	// A refused value inside More opens it, so the message is never hidden.
	$effect(() => {
		if (hasMoreError(fields)) moreOpen = true;
	});

	const money = (cents: number) => formatMoney(Math.round(cents), currency, 'en-US');

	/** The cost lines the editor currently describes; rows with no item picked yet don't count. */
	const costLines = $derived.by(() => {
		const out: CostLine[] = [];
		for (const l of lines) {
			const c = (l.kind === 'content' ? contentChoices : packagingChoices).find(
				(x) => x.id === l.itemId
			);
			if (!c) continue;
			out.push({
				key: l.key,
				kind: l.kind,
				qty: parseAmount(l.amount),
				unit: l.unit as UnitId,
				units: c.units,
				centsPerBase: c.centsPerBase,
				costIncomplete: c.costIncomplete
			});
		}
		return out;
	});
	const cost = $derived(packCost(costLines));
	// No content lines: what has been stocked. Content lines but no known line cost: unknown.
	const costCents = $derived(cost ? (cost.cents > 0 ? cost.cents : null) : stockAvgCents);
	const priceCents = $derived.by(() => {
		try {
			return parseMoney(price);
		} catch {
			return null;
		}
	});
	const profit = $derived.by(() => {
		if (costCents === null || priceCents === null) return null;
		const cents = priceCents - Math.round(costCents);
		return { cents, percent: priceCents > 0 ? Math.round((cents / priceCents) * 100) : null };
	});

	let photoInput = $state<HTMLInputElement>();
	let fileName = $state<string | null>(null);
	let preview = $state<string | null>(null);
	let photoError = $state<string | null>(null);
	function chose(e: Event) {
		const file = (e.currentTarget as HTMLInputElement).files?.[0];
		if (preview) URL.revokeObjectURL(preview);
		preview = file ? URL.createObjectURL(file) : null;
		fileName = file?.name ?? null;
	}
	const shownPhoto = $derived(preview ?? photoSrc);
</script>

<form
	method="post"
	{action}
	data-hydrated={hydrated ? 'true' : undefined}
	enctype="multipart/form-data"
	use:enhance={async ({ formData, cancel }) => {
		photoError = null;
		const file = formData.get('photo');
		if (file instanceof File && file.size > 0) {
			const photo = await downscaleImage(file);
			if (photo.size > MAX_PHOTO_BYTES) {
				photoError = 'Photo must be 10 MB or less';
				cancel();
				return;
			}
			formData.set('photo', photo);
		}
		return async ({ update }) => {
			await update({ reset: false });
		};
	}}
>
	<div class="cols">
		<div class="name">
			<label>
				Name
				<input name="name" required autocomplete="off" bind:value={name} />
			</label>
			{#if fields?.name}<p role="alert">{fields.name}</p>{/if}
		</div>

		<section class="card whats" aria-labelledby="whats-in-it">
			<h2 id="whats-in-it">What's in it</h2>
			<ProductLinesEditor bind:lines {contentChoices} {packagingChoices} {fields} />
		</section>

		<div class="right">
			<label>
				Price
				<input name="price" inputmode="decimal" autocomplete="off" bind:value={price} />
			</label>
			{#if fields?.price}<p role="alert">{fields.price}</p>{/if}

			<section class="card" aria-label="Cost">
				<dl>
					<div>
						<dt>Cost</dt>
						<dd>
							{costCents === null ? '\u2014' : money(costCents)}
							{#if cost?.incomplete}<span class="pill">Cost incomplete</span>{/if}
							{#if !cost && costCents !== null}<small class="dim">from what you stock</small>{/if}
						</dd>
					</div>
					<div>
						<dt>Gross profit</dt>
						<dd>
							{#if profit}
								{money(profit.cents)}{profit.percent === null ? '' : ` \u00b7 ${profit.percent}%`}
							{:else}
								&mdash;
							{/if}
						</dd>
					</div>
				</dl>
			</section>

			<section class="photo" aria-labelledby="photo-h">
				<h2 id="photo-h">Photo</h2>
				{#if preview}<img src={preview} alt="Product" />{:else if photoSrc}<AppImage
						src={photoSrc}
						alt="Product"
					/>{/if}
				<label class="filebtn">
					{shownPhoto ? 'Change photo' : 'Add photo'}
					<input
						name="photo"
						type="file"
						accept="image/*"
						hidden={!!platform.pickPhoto}
						bind:this={photoInput}
						onchange={chose}
					/>
				</label>
				<PickPhoto input={photoInput} />
				{#if fileName}<small class="dim">{fileName}</small>{/if}
				{#if photoError}<p role="alert">{photoError}</p>{/if}
			</section>
		</div>

		<details class="more" bind:open={moreOpen}>
			<summary>More: taxable, for sale, colour, sort order</summary>
			<label class="check">
				<input type="checkbox" name="taxable" bind:checked={taxable} />
				Taxable
			</label>
			<label class="check">
				<input type="checkbox" name="forSale" bind:checked={forSale} />
				For sale
			</label>

			<label>
				Sort order
				<input name="sortOrder" type="number" step="1" bind:value={sortOrder} />
			</label>
			{#if fields?.sortOrder}<p role="alert">{fields.sortOrder}</p>{/if}

			<fieldset>
				<legend>Color</legend>
				<div class="swatches">
					<label class="swatch none">
						<input type="radio" name="color" value="" bind:group={color} />
						<span>None</span>
					</label>
					{#each colors as c (c.id)}
						<label class="swatch" style="--sw: {c.hex}">
							<input type="radio" name="color" value={c.hex} bind:group={color} />
							<span>{c.label}</span>
						</label>
					{/each}
				</div>
			</fieldset>
			{#if fields?.color}<p role="alert">{fields.color}</p>{/if}
		</details>
	</div>

	<div class="actions">
		<button type="submit" class="primary">{submitLabel}</button>
		{#if cancelHref}<a class="btn" href={cancelHref}>Cancel</a>{/if}
	</div>
</form>

<style>
	.check {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		min-height: 44px;
	}
	.check input {
		width: 1.4rem;
		height: 1.4rem;
	}
	fieldset {
		border: 0;
		padding: 0;
		margin: 0.75rem 0;
	}
	.swatches {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
	.swatch {
		position: relative;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-width: 44px;
		min-height: 44px;
		padding: 0 0.8rem;
		border-radius: 8px;
		border: 2px solid var(--border);
		background: var(--sw, var(--surface-alt));
		color: var(--text);
		cursor: pointer;
	}
	.swatch:not(.none) {
		color: #fff;
	}
	.swatch.none {
		color: var(--text);
	}
	.swatch input {
		position: absolute;
		opacity: 0;
		inset: 0;
		width: 100%;
		height: 100%;
		margin: 0;
		cursor: pointer;
	}
	.swatch:has(input:checked) {
		outline: 3px solid var(--text);
		outline-offset: 2px;
		font-weight: 700;
	}
	.swatch:has(input:focus-visible) {
		outline: 3px solid var(--accent);
		outline-offset: 2px;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.75rem;
		margin-top: 1rem;
	}
	.btn {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		padding: 0 1rem;
		text-decoration: none;
	}
	.dim {
		color: var(--text-dim);
	}
	.cols {
		display: grid;
		gap: 0 1.5rem;
	}
	/* Phone: Name, What's in it, Price + cost + photo, then More. */
	.name {
		order: 1;
	}
	.whats {
		order: 2;
	}
	.right {
		order: 3;
	}
	.more {
		order: 4;
	}
	@media (min-width: 900px) {
		.cols {
			grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
			grid-template-areas:
				'name right'
				'whats right'
				'more right';
			grid-template-rows: auto auto 1fr;
		}
		.name {
			grid-area: name;
		}
		.whats {
			grid-area: whats;
		}
		.right {
			grid-area: right;
		}
		.more {
			grid-area: more;
		}
	}
	.card {
		border: 1px solid var(--border);
		border-radius: 8px;
		padding: 0.5rem 0.9rem;
		margin: 0.75rem 0;
	}
	.card h2 {
		font-size: 1rem;
		margin: 0.25rem 0;
	}
	dl {
		margin: 0;
	}
	dl div {
		display: flex;
		justify-content: space-between;
		gap: 1rem;
		padding: 0.35rem 0;
	}
	dt {
		color: var(--text-dim);
	}
	dd {
		margin: 0;
		font-weight: 700;
	}
	dd small {
		font-weight: 400;
	}
	.pill {
		margin-left: 0.25rem;
		font-size: 0.8rem;
		font-weight: 700;
		padding: 0.1rem 0.5rem;
		border-radius: 999px;
		border: 1px solid var(--warn);
		color: var(--warn);
	}
	.photo h2 {
		font-size: 1rem;
		margin: 0.75rem 0 0.25rem;
	}
	.photo :global(img) {
		display: block;
		max-width: 100%;
		max-height: 14rem;
		border-radius: 6px;
		margin-bottom: 0.5rem;
	}
	.filebtn {
		display: block;
	}
	.filebtn input {
		min-height: 44px;
	}
	.more {
		margin: 1rem 0;
	}
	.more summary {
		min-height: 44px;
		display: flex;
		align-items: center;
		cursor: pointer;
	}
</style>
