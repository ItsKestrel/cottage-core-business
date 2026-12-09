<script lang="ts">
	import { enhance } from '../../../lib/backend/enhance';
	import { onMount, untrack } from 'svelte';
	import DayField from '../../../lib/components/DayField.svelte';
	import { parseAmount } from '../../../lib/amount';
	import { amountNumber, lotAmountText, typedBase, unitPlural } from '../../../lib/lot-amount';
	import { packWord } from '../../../lib/pack-words';
	import { formatQty } from '../../../lib/units';
	import type { PackageView } from '../../../lib/core/products/pack-action';

	let {
		product,
		itemId,
		form,
		message,
		errorField,
		back = null
	}: {
		product: { id: string; name: string };
		itemId: string;
		form: NonNullable<PackageView['form']>;
		message: string | null;
		errorField: string | null;
		back?: string | null;
	} = $props();

	type Take = NonNullable<PackageView['form']>['takes'][number];

	const EPSILON = 1e-9;
	const MEASURED = ['batch', 'g', 'ml'];
	const round9 = (n: number) => Math.round(n * 1e9) / 1e9;
	/** An amount in base units as typed: "8", "1.5" (kg), "1/2" (batch). */
	const typed = (base: number, t: Take) => amountNumber(base / t.shown.factor, t.shown.label);

	let hydrated = $state(false);
	onMount(() => (hydrated = true));

	// Only the first load decides the starting count.
	const startPacks = untrack(() => form.packsDefault ?? 1);
	let packsText = $state(String(startPacks));
	const packs = $derived.by(() => {
		const n = parseAmount(packsText);
		return n !== null && Number.isInteger(n) && n >= 1 ? n : null;
	});

	/** Each content line scaled to `n` packs; a line with no known amount is left to type. */
	function scaled(n: number, keep: Record<string, string> = {}): Record<string, string> {
		const out: Record<string, string> = {};
		for (const t of form.takes)
			out[t.itemId] = t.perPackBase === null ? (keep[t.itemId] ?? '') : typed(t.perPackBase * n, t);
		return out;
	}
	// The amounts start at one pack's; changing the packs rescales them (typed swaps reset).
	let amounts = $state<Record<string, string>>(scaled(startPacks));
	function onPacks() {
		if (packs !== null) amounts = scaled(packs, amounts);
	}

	/** What each line takes, in base units; null when its amount can't be read yet. */
	const takeBase = $derived(
		Object.fromEntries(
			form.takes.map((t) => {
				// The scaled amount, or all on hand, typed back as shown is exactly that.
				const scaled =
					t.perPackBase !== null && packs !== null ? [round9(t.perPackBase * packs)] : [];
				const n = typedBase(amounts[t.itemId] ?? '', t.shown, [...scaled, t.beforeBase]);
				return [t.itemId, n === null || n < 0 ? null : n];
			})
		) as Record<string, number | null>
	);

	/** "✓ 24 cookies for 2 dozen", or what's off. Warns, never blocks. */
	const check = $derived.by((): { ok: boolean; text: string } | null => {
		if (packs === null || !form.takes.length) return null;
		const missing = form.takes.find((t) => takeBase[t.itemId] === null);
		if (missing) return { ok: false, text: `Enter how much ${missing.itemName} to take` };
		const total = round9(form.takes.reduce((s, t) => s + takeBase[t.itemId]!, 0));
		// A line with no known amount expects whatever is typed for it, as packing does.
		const expected = round9(
			form.takes.reduce(
				(s, t) => s + (t.perPackBase === null ? takeBase[t.itemId]! : t.perPackBase * packs),
				0
			)
		);
		const word = `${packs} ${packWord(product.name, packs)}`;
		const first = form.takes[0];
		const same = form.takes.every(
			(t) => t.unitLabel === first.unitLabel && t.shown.label === first.shown.label
		);
		const ok = Math.abs(total - expected) <= EPSILON;
		if (!same)
			return ok
				? { ok, text: `✓ Contents for ${word}` }
				: { ok, text: `Amounts differ from the contents for ${word}` };
		const totalText = lotAmountText(total / first.shown.factor, first.shown.label);
		return ok
			? { ok, text: `✓ ${totalText} for ${word}` }
			: { ok, text: `${totalText} for ${word} - expected ${typed(expected, first)}` };
	});

	const packagingNumbers = $derived(
		form.packaging
			.map(
				(p) =>
					`${formatQty(p.qty * (packs ?? 1))}${p.unitLabel === 'each' ? '' : ` ${p.unitLabel}`}`
			)
			.join('+')
	);
	const packagingNames = $derived(form.packaging.map((p) => p.itemName).join(', '));

	// Without JavaScript a refused pack reloads this URL, so it keeps the good, product and order.
	const postAction = $derived.by(() => {
		const q = new URLSearchParams({ item: itemId, product: product.id });
		if (form.forOrder) {
			q.set('order', form.forOrder.orderId);
			q.set('line', form.forOrder.lineId);
		}
		return `?${q}&/pack`;
	});

	let location = $state('fresh');
	let day = $state('');
	let busy = $state(false);
</script>

<div class="pack" data-hydrated={hydrated ? 'true' : undefined}>
	{#if form.forOrder}<p class="for">For {form.forOrder.title}</p>{/if}

	{#if form.takes.length === 0}
		<p class="empty">
			This product doesn't say what goes in it yet.
			<a class="textlink" href="/products/{product.id}">Set its contents</a>
		</p>
	{:else}
		<form
			method="post"
			action={postAction}
			use:enhance={() => {
				busy = true;
				return async ({ update }) => {
					await update({ reset: false });
					busy = false;
				};
			}}
		>
			<!-- Enter before the page is live must not post the form half filled. -->
			{#if !hydrated}<button type="submit" class="sr-only" disabled tabindex="-1">Pack</button>{/if}
			<input type="hidden" name="product" value={product.id} />
			<input type="hidden" name="item" value={itemId} />
			{#if back}<input type="hidden" name="back" value={back} />{/if}
			{#if form.forOrder}
				<input type="hidden" name="order" value={form.forOrder.orderId} />
				<input type="hidden" name="line" value={form.forOrder.lineId} />
			{/if}
			<label class="field">
				<span>How many packs?</span>
				<input
					class="inp"
					name="packs"
					inputmode="numeric"
					autocomplete="off"
					aria-invalid={errorField === 'packs' ? 'true' : undefined}
					bind:value={packsText}
					oninput={onPacks}
					onfocus={(e) => e.currentTarget.select()}
				/>
			</label>

			<section aria-labelledby="takes-h">
				<h2 id="takes-h">Takes</h2>
				<table>
					<tbody>
						{#each form.takes as t (t.itemId)}
							{@const base = takeBase[t.itemId]}
							{@const after = base === null ? null : round9(t.beforeBase - base)}
							<tr>
								<td class="n">
									<span class="amt">
										<input
											class="inp sm"
											name="take.{t.itemId}"
											inputmode="decimal"
											autocomplete="off"
											aria-label="Take {t.itemName}"
											aria-invalid={errorField === `take.${t.itemId}` ? 'true' : undefined}
											bind:value={amounts[t.itemId]}
											onfocus={(e) => e.currentTarget.select()}
										/>
										<!-- Counted goods need no unit: the name says what they are. -->
										{#if MEASURED.includes(t.unitLabel)}
											<span class="unit">{unitPlural(t.shown.label)}</span>
										{/if}
									</span>
								</td>
								<td>
									{t.itemName}
									<span class="note" class:short={after !== null && after < -EPSILON}>
										({typed(t.beforeBase, t)} &rarr; {after === null ? '?' : typed(after, t)})
									</span>
									{#if t.perPackBase === null}
										<span class="note need">
											The product's amount can't be worked out - enter it
										</span>
									{/if}
								</td>
							</tr>
						{/each}
						{#if form.packaging.length}
							<tr>
								<td class="n">{packagingNumbers}</td>
								<td>{packagingNames}</td>
							</tr>
						{/if}
					</tbody>
				</table>
			</section>

			{#if check}
				<p class="check" class:ok={check.ok} class:warn={!check.ok}>{check.text}</p>
			{/if}

			<div class="field">
				<span id="where-h">Where?</span>
				<span class="seg" role="radiogroup" aria-labelledby="where-h">
					<label>
						<input type="radio" name="location" value="fresh" bind:group={location} />Fresh
					</label>
					<label>
						<input type="radio" name="location" value="frozen" bind:group={location} />Frozen
					</label>
				</span>
			</div>

			<DayField today={form.today} bind:value={day} />

			{#if message}<p class="err" role="alert">{message}</p>{/if}
			<button type="submit" class="btn" disabled={busy}>
				{busy ? 'Packing...' : packs === null ? 'Pack' : `Pack ${packs}`}
			</button>
			<p class="note">Oldest lots are used first.</p>
		</form>
	{/if}
</div>

<style>
	.pack {
		overflow-wrap: anywhere;
	}
	.for {
		margin: 0;
		color: var(--text-dim);
	}
	h2 {
		margin: 1rem 0 0.4rem;
		font-size: 0.75rem;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--accent);
	}
	.field {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: center;
		gap: 0.5rem;
		margin: 0.75rem 0;
	}
	.inp {
		width: 5rem;
		min-height: 40px;
		box-sizing: border-box;
		padding: 0.4rem 0.6rem;
		border: 1px solid var(--border);
		border-radius: 6px;
		background: var(--bg);
		color: var(--text);
		font: inherit;
		text-align: right;
	}
	.inp.sm {
		width: 4rem;
		min-height: 36px;
		padding: 0.25rem 0.45rem;
	}
	.inp[aria-invalid='true'] {
		border-color: var(--warn);
	}
	table {
		width: 100%;
		border-collapse: collapse;
	}
	td {
		padding: 0.35rem 0.25rem;
		border-bottom: 1px dashed var(--border);
		vertical-align: middle;
	}
	td.n {
		width: 1%;
		white-space: nowrap;
		text-align: right;
		padding-right: 0.6rem;
	}
	.amt {
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
	}
	.unit {
		font-size: 0.85rem;
		color: var(--text-dim);
	}
	.note {
		color: var(--text-dim);
		font-size: 0.85rem;
	}
	.note.short {
		color: var(--warn);
	}
	.need {
		display: block;
		color: var(--warn);
	}
	.check {
		margin: 0.5rem 0 0;
		font-size: 0.9rem;
	}
	.check.ok {
		color: var(--badge-3);
	}
	.check.warn {
		display: inline-block;
		color: var(--warn);
		background: var(--warn-soft);
		border-radius: 4px;
		padding: 0.1rem 0.4rem;
	}
	.seg {
		display: inline-flex;
		border: 1px solid var(--border);
		border-radius: 6px;
		overflow: hidden;
	}
	.seg label {
		position: relative;
		/* The global label margin would leave the highlight short of the control. */
		margin: 0;
		display: inline-flex;
		align-items: center;
		min-height: 36px;
		padding: 0 0.8rem;
		cursor: pointer;
		font-size: 0.9rem;
	}
	/* The radio covers its label, so the whole segment is its tap target. */
	.seg input {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		margin: 0;
		opacity: 0;
		cursor: pointer;
	}
	.seg label:has(input:checked) {
		background: var(--accent);
		color: var(--accent-text);
	}
	.seg label:has(input:focus-visible) {
		outline: 2px solid var(--accent-2);
		outline-offset: -2px;
	}
	.btn {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 100%;
		box-sizing: border-box;
		min-height: 44px;
		margin-top: 0.5rem;
		padding: 0.6rem 1rem;
		border: 1.5px solid var(--accent);
		border-radius: 8px;
		background: var(--accent);
		color: var(--accent-text);
		font: inherit;
		font-weight: 600;
		cursor: pointer;
	}
	.btn:disabled {
		opacity: 0.6;
		cursor: default;
	}
	.err {
		color: var(--warn);
		font-weight: 600;
		margin: 0.5rem 0 0;
	}
	.empty {
		color: var(--text-dim);
	}
	@media (pointer: coarse) {
		.inp,
		.inp.sm,
		.seg label {
			min-height: 44px;
		}
	}
</style>
