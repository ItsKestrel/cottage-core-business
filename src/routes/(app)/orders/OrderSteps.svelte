<script lang="ts">
	import { enhance } from '../../../lib/backend/enhance';
	import { beforeNavigate, goto } from '$app/navigation';
	import { onMount, tick } from 'svelte';
	import { formatMoney } from '../../../lib/money';
	import type { TaxSetup } from '../../../lib/sale-math';
	import type { OrderFormValues } from '../../../lib/core/orders/form';
	import CustomerStep from './steps/CustomerStep.svelte';
	import ItemsStep from './steps/ItemsStep.svelte';
	import ReviewStep from './steps/ReviewStep.svelte';
	import WhenStep from './steps/WhenStep.svelte';
	import {
		STEP_OF,
		blankDraft,
		centsOr,
		formFields,
		lineKey,
		priceDraft,
		type Draft,
		type MenuProduct,
		type SavedDiscount
	} from './draft';

	let {
		mode,
		menu,
		recipes,
		savedDiscounts,
		tax,
		currency,
		dueByDate,
		today,
		values,
		step: firstStep = 0,
		title = '',
		locked = false,
		cancelHref,
		fields
	}: {
		mode: 'new' | 'edit';
		menu: MenuProduct[];
		recipes: { id: string; name: string }[];
		savedDiscounts: SavedDiscount[];
		tax: TaxSetup;
		currency: string;
		dueByDate: Record<string, string[]>;
		/** The business's today, YYYY-MM-DD. */
		today: string;
		/** The saved order, when editing. */
		values?: OrderFormValues;
		step?: number;
		/** "#12 Jane Doe", when editing. */
		title?: string;
		/** A picked-up order: its items and pricing can't change. */
		locked?: boolean;
		cancelHref: string;
		fields?: Record<string, string>;
	} = $props();

	const STEPS = ['Customer', 'Items', 'When', 'Review'];

	/* svelte-ignore state_referenced_locally */
	const start: Draft = values
		? {
				...values,
				lines: values.lines.map((l) => ({
					key: lineKey(),
					id: l.id,
					kind: l.kind,
					productId: l.productId,
					name: l.description,
					qty: Number(l.qty) || 1,
					price: l.price,
					menuCents: menu.find((p) => p.id === l.productId)?.priceCents ?? null,
					// A kept product line keeps its saved price when the box is cleared.
					storedCents:
						l.id && l.kind === 'product' && l.price.trim() !== '' ? centsOr(l.price, 0) : null,
					recipeId: l.recipeId,
					roughCost: l.roughCost,
					taxable: l.taxable
				}))
			}
		: blankDraft();
	let draft = $state<Draft>(structuredClone(start));
	const startJson = JSON.stringify(formFields(start));
	/* svelte-ignore state_referenced_locally */
	let step = $state(firstStep);
	/* svelte-ignore state_referenced_locally */
	let reached = $state(mode === 'edit' ? 3 : firstStep);

	let hydrated = $state(false);
	onMount(() => (hydrated = true));

	const money = (c: number) => formatMoney(Math.round(c), currency, 'en-US');
	const priced = $derived(priceDraft(draft, tax));
	const named = $derived(draft.customerName.trim() !== '');
	const dated = $derived(/^\d{4}-\d{2}-\d{2}$/.test(draft.dueDate));
	const ready = (i: number) => (i === 0 ? named : i === 2 ? dated : true);
	const dirty = $derived(JSON.stringify(formFields(draft)) !== startJson);

	async function go(i: number) {
		step = i;
		reached = Math.max(reached, i);
		await tick();
		document.querySelector<HTMLElement>('.order-steps h1')?.scrollIntoView({ block: 'nearest' });
	}

	// ---- saving ----
	let posting = $state(false);
	let leaving = false;
	const errors = $derived(fields ? Object.values(fields) : []);
	$effect(() => {
		// A refused save opens the step with the first problem.
		if (!fields) return;
		const at = Object.keys(fields)
			.map((k) => STEP_OF[k] ?? 3)
			.sort()[0];
		if (at !== undefined) step = at;
	});

	// ---- leaving with a draft asks first ----
	let discardTo = $state<URL | null>(null);
	beforeNavigate((nav) => {
		if (leaving || posting || !dirty) return;
		if (nav.type === 'leave') {
			nav.cancel();
			return;
		}
		if (!nav.to) return;
		nav.cancel();
		discardTo = nav.to.url;
	});
	function discard() {
		const to = discardTo;
		discardTo = null;
		leaving = true;
		if (!to) return;
		if (to.origin === location.origin) void goto(to);
		else location.href = to.href;
	}
</script>

<div class="order-steps" data-hydrated={hydrated ? 'true' : undefined}>
	<div class="top">
		<h1>
			{#if mode === 'edit'}Edit {title}{:else}New order{#if step > 0 && named}
					· {draft.customerName.trim()}{/if}{/if}
		</h1>
		{#if step >= 2}<span class="bal">{money(priced.totalCents)}</span>{/if}
		<a class="btn alt" href={cancelHref}>Cancel</a>
	</div>

	<ol class="steps" aria-label="Steps">
		{#each STEPS as s, i (s)}
			{@const done = i !== step && i <= reached && ready(i)}
			<li>
				<button
					type="button"
					class:on={i === step}
					class:done
					aria-current={i === step ? 'step' : undefined}
					disabled={i === step || i > reached}
					onclick={() => go(i)}
				>
					{i + 1}<span class="name" class:keep={i === step}>&nbsp;{s}</span>{done ? ' ✓' : ''}
				</button>
			</li>
		{/each}
	</ol>

	{#if errors.length}
		<div class="warning" role="alert">
			{#each errors as e (e)}<p>{e}</p>{/each}
		</div>
	{/if}

	{#snippet saveChanges()}
		{#if mode === 'edit'}
			<button type="submit" form="order-form" class="btn" disabled={!hydrated || posting || !named}>
				Save changes
			</button>
		{/if}
	{/snippet}

	{#if step === 0}
		<CustomerStep bind:draft />
		<div class="foot">
			{@render saveChanges()}
			<button type="button" class="btn big" disabled={!named} onclick={() => go(1)}>
				Next: Items ›
			</button>
		</div>
	{:else if step === 1}
		<ItemsStep
			bind:draft
			{menu}
			{recipes}
			{money}
			{priced}
			{locked}
			taxOn={tax.mode !== 'off'}
			onback={() => go(0)}
			onnext={() => go(2)}
			{saveChanges}
		/>
	{:else if step === 2}
		<WhenStep bind:draft {dueByDate} {today} />
		<div class="foot">
			<button type="button" class="btn alt big" onclick={() => go(1)}>‹ Back</button>
			<span class="grow"></span>
			{@render saveChanges()}
			<button type="button" class="btn big" disabled={!dated} onclick={() => go(3)}>
				Next: Review ›
			</button>
		</div>
	{:else}
		<ReviewStep bind:draft {mode} {money} {priced} {tax} {savedDiscounts} {locked} onedit={go} />
		<div class="foot">
			<button type="button" class="btn alt big" onclick={() => go(2)}>‹ Back</button>
			<span class="grow"></span>
			{#if mode === 'new'}
				<button
					type="submit"
					form="order-form"
					name="then"
					value="deposit"
					class="btn alt big"
					disabled={!hydrated || posting || !named || !dated}
				>
					Save and take a deposit
				</button>
				<button
					type="submit"
					form="order-form"
					class="btn big"
					disabled={!hydrated || posting || !named || !dated}
				>
					Save order
				</button>
			{:else}
				{@render saveChanges()}
			{/if}
		</div>
	{/if}

	<form
		id="order-form"
		method="post"
		use:enhance={() => {
			posting = true;
			return async ({ result, update }) => {
				if (result.type === 'redirect') leaving = true;
				try {
					await update({ reset: false });
				} finally {
					posting = false;
				}
			};
		}}
	>
		{#each formFields(draft) as [name, value], i (i)}
			<input type="hidden" {name} {value} />
		{/each}
	</form>
</div>

{#if discardTo}
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<div
		class="sheet-wrap"
		onclick={(e) => e.target === e.currentTarget && (discardTo = null)}
		onkeydown={(e) => e.key === 'Escape' && (discardTo = null)}
	>
		<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="discard-h">
			<h2 id="discard-h">Discard this order?</h2>
			<p>
				{mode === 'edit'
					? 'Your changes have not been saved.'
					: 'Nothing has been saved yet. The customer and items you entered will be lost.'}
			</p>
			<div class="acts">
				<button type="button" class="btn warn" onclick={discard}>Discard</button>
				<span class="grow"></span>
				<button type="button" class="btn" onclick={() => (discardTo = null)}>Keep editing</button>
			</div>
		</div>
	</div>
{/if}

<style>
	.top {
		display: flex;
		align-items: center;
		gap: 0.75rem;
	}
	.top h1 {
		flex: 1;
		min-width: 0;
		margin: 0;
		font-size: 1.4rem;
		overflow-wrap: anywhere;
	}
	.bal {
		font-weight: 800;
		white-space: nowrap;
	}
	.steps {
		display: flex;
		gap: 0.3rem;
		list-style: none;
		padding: 0;
		margin: 0.75rem 0;
	}
	.steps li {
		flex: 1;
		min-width: 0;
	}
	.steps button {
		width: 100%;
		min-height: 44px;
		padding: 0.25rem;
		border-radius: 6px;
		background: var(--surface-alt);
		color: var(--text-dim);
		font-weight: 600;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.steps button:disabled {
		cursor: default;
	}
	.steps button.on {
		background: var(--accent);
		color: var(--accent-text);
	}
	.steps button.done {
		background: color-mix(in srgb, var(--badge-3) 18%, var(--bg));
		color: var(--text);
	}
	.foot {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: flex-end;
		gap: 0.5rem;
		margin-top: 1rem;
	}
	.grow {
		flex: 1;
	}
	.warning p {
		margin: 0.25rem 0;
	}
	@media (max-width: 639px) {
		.steps .name:not(.keep) {
			display: none;
		}
		.foot .btn {
			flex: 1 1 auto;
		}
		.foot .grow {
			display: none;
		}
	}
</style>
