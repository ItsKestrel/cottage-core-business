<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';

	let {
		discount,
		amountText,
		first,
		last,
		posting,
		keep,
		plain,
		hydrated,
		errors,
		fallback
	}: {
		discount: { id: string; label: string };
		amountText: string;
		first: boolean;
		last: boolean;
		posting: boolean;
		keep: SubmitFunction;
		plain: SubmitFunction;
		hydrated: boolean;
		errors: (string | undefined)[];
		fallback?: { label?: string; amount?: string };
	} = $props();

	// svelte-ignore state_referenced_locally
	let label = $state(fallback?.label ?? discount.label);
	// svelte-ignore state_referenced_locally
	let amount = $state(fallback?.amount ?? amountText);
</script>

<li>
	<form method="post" action="?/editDiscount" use:enhance={keep} class="row">
		{#if !hydrated}<button type="submit" class="guard" disabled tabindex="-1" aria-hidden="true"
			></button>{/if}
		<input type="hidden" name="id" value={discount.id} />
		<label class="grow">
			<span class="sr">Name of {discount.label}</span>
			<input name="label" required maxlength="40" bind:value={label} />
		</label>
		<label class="amt">
			<span class="sr">Amount of {discount.label}</span>
			<input name="amount" required inputmode="decimal" bind:value={amount} />
		</label>
		<button type="submit" disabled={posting}>Save</button>
	</form>
	{#each errors as e, i (i)}
		{#if e}<p role="alert">{e}</p>{/if}
	{/each}
	<div class="row">
		<form method="post" action="?/moveDiscount" use:enhance={plain}>
			<input type="hidden" name="id" value={discount.id} />
			<input type="hidden" name="dir" value="up" />
			<button type="submit" class="secondary" disabled={posting || first}>
				Move {discount.label} up
			</button>
		</form>
		<form method="post" action="?/moveDiscount" use:enhance={plain}>
			<input type="hidden" name="id" value={discount.id} />
			<input type="hidden" name="dir" value="down" />
			<button type="submit" class="secondary" disabled={posting || last}>
				Move {discount.label} down
			</button>
		</form>
		<form method="post" action="?/archiveDiscount" use:enhance={plain}>
			<input type="hidden" name="id" value={discount.id} />
			<button type="submit" class="secondary" disabled={posting}>Archive {discount.label}</button>
		</form>
	</div>
</li>

<style>
	li {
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
	.row input:not([type='hidden']) {
		width: 100%;
	}
	.guard {
		display: none;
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
</style>
