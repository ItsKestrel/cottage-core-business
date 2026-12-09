<script lang="ts">
	import { untrack } from 'svelte';
	import { enhance } from '../../../../lib/backend/enhance';
	import type { SubmitFunction } from '$app/forms';
	import { page } from '$app/state';
	import ItemCombobox from '../../../../lib/components/ItemCombobox.svelte';
	import Sheet from '../../../../lib/components/Sheet.svelte';
	import { actionErrors, actionValues } from '../../../../lib/item-page';
	import type { SupplyChoice } from '../../../../lib/core/events/supplies';
	import type { ExtraView } from '../../../../lib/core/orders/extras';

	let {
		extras,
		choices,
		open: orderOpen,
		form
	}: {
		extras: ExtraView[];
		choices: SupplyChoice[];
		/** Not picked up or cancelled: extras can still change. */
		open: boolean;
		form: unknown;
	} = $props();

	// An action URL that keeps the page's own params (?tab=kitchen), so saving stays on Kitchen.
	const act = (name: string) =>
		`?${[
			...[...page.url.searchParams]
				.filter(([k]) => !k.startsWith('/'))
				.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`),
			`/${name}`
		].join('&')}`;

	const options = $derived(choices.map((c) => ({ id: c.id, label: c.name })));
	const failed = () => Object.keys(actionErrors(form, 'addExtra')).length > 0;
	let adding = $state(untrack(failed));
	let itemId = $state('');
	let newName = $state('');
	let qty = $state('');
	let unit = $state('each');

	const unitChoices = $derived(
		choices.find((c) => c.id === itemId)?.unitOptions ?? [{ id: 'each', label: 'each' }]
	);
	const pick = (id: string) => {
		const c = choices.find((x) => x.id === id);
		if (c && !c.unitOptions.some((u) => u.id === unit)) unit = c.displayUnit;
	};
	const fill = (typed: Record<string, string> = {}) => {
		itemId = typed.itemId ?? '';
		newName = '';
		qty = typed.qty ?? '';
		unit = typed.unit ?? 'each';
	};
	const errs = $derived(actionErrors(form, 'addExtra'));
	const removeErr = $derived(actionErrors(form, 'removeExtra').extra ?? null);
	untrack(() => {
		if (failed()) fill(actionValues(form, 'addExtra'));
	});
	$effect(() => {
		if (failed())
			untrack(() => {
				adding = true;
				fill(actionValues(form, 'addExtra'));
			});
	});

	let pending = $state<string | null>(null);
	const track =
		(key: string, done?: () => void): SubmitFunction =>
		() => {
			pending = key;
			return async ({ result, update }) => {
				try {
					await update({ reset: false });
					if (result.type === 'success') done?.();
				} finally {
					pending = null;
				}
			};
		};
	const close = () => (adding = false);
</script>

<section class="card" aria-labelledby="extras-h">
	<div class="head">
		<h2 id="extras-h">Extras <span class="dim">· free with the order</span></h2>
		{#if orderOpen}
			<button
				type="button"
				class="alt"
				onclick={() => {
					fill();
					adding = true;
				}}
			>
				+ Add extra
			</button>
		{/if}
	</div>
	{#each extras as x (x.id)}
		<div class="ln">
			<span><b>{x.name}</b> <span class="dim">· {x.amountText}</span></span>
			{#if orderOpen}
				<form method="post" action={act('removeExtra')} use:enhance={track(`rm-${x.id}`)}>
					<input type="hidden" name="extraId" value={x.id} />
					<button
						type="submit"
						class="alt"
						aria-label="Remove {x.name}"
						disabled={pending !== null}
					>
						Remove
					</button>
				</form>
			{/if}
		</div>
	{:else}
		<p class="dim">A drizzle or toppings you give away: taken from stock when it's picked up.</p>
	{/each}
	{#if removeErr}<p role="alert">{removeErr}</p>{/if}
</section>

<Sheet title="Add extra" open={adding} onclose={close}>
	<form method="post" action={act('addExtra')} use:enhance={track('addExtra', close)}>
		<input type="hidden" name="itemId" value={itemId} />
		<ItemCombobox {options} bind:value={itemId} bind:newName label="Item" onpick={pick} />
		{#if errs.item}<p role="alert">{errs.item}</p>{/if}
		<label for="extra-qty">Amount</label>
		<span class="amount">
			<input id="extra-qty" name="qty" bind:value={qty} inputmode="decimal" autocomplete="off" />
			<select name="unit" bind:value={unit} aria-label="Unit">
				{#each unitChoices as u (u.id)}
					<option value={u.id}>{u.label}</option>
				{/each}
			</select>
		</span>
		{#if errs.qty}<p role="alert">{errs.qty}</p>{/if}
		{#if errs.unit}<p role="alert">{errs.unit}</p>{/if}
		{#if errs.extra}<p role="alert">{errs.extra}</p>{/if}
		<div class="buttons">
			<button type="submit" disabled={pending !== null}>Save</button>
			<button type="button" class="alt" onclick={close}>Cancel</button>
		</div>
	</form>
</Sheet>

<style>
	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
	.ln {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 0.5rem;
		padding: 0.25rem 0;
	}
	.ln form {
		margin: 0;
	}
	form label {
		display: block;
		margin: 0.75rem 0 0.25rem;
	}
	.amount {
		display: flex;
		gap: 0.5rem;
	}
	.amount input {
		max-width: 8rem;
	}
	.buttons {
		display: flex;
		gap: 0.5rem;
		margin-top: 0.75rem;
	}
	button,
	.alt {
		min-height: 44px;
	}
	.alt {
		background: var(--surface-alt);
		color: var(--text);
		border: 1px solid var(--border);
	}
	.dim {
		color: var(--text-dim);
	}
</style>
