<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';

	let {
		payment,
		first,
		last,
		posting,
		keep,
		plain,
		hydrated,
		error,
		archiveError,
		fallback
	}: {
		payment: { id: string; label: string; isCash: boolean };
		first: boolean;
		last: boolean;
		posting: boolean;
		keep: SubmitFunction;
		plain: SubmitFunction;
		hydrated: boolean;
		error?: string;
		archiveError?: string;
		fallback?: { label?: string };
	} = $props();

	// Bound, so edits survive a failed post and a tick made before hydration is kept.
	// svelte-ignore state_referenced_locally
	let label = $state(fallback?.label ?? payment.label);
	// svelte-ignore state_referenced_locally
	let isCash = $state(payment.isCash);
</script>

<li>
	<form method="post" action="?/renamePayment" use:enhance={keep} class="row">
		{#if !hydrated}<button type="submit" class="guard" disabled tabindex="-1" aria-hidden="true"
			></button>{/if}
		<input type="hidden" name="id" value={payment.id} />
		<label class="grow">
			<span class="sr">Name of {payment.label}</span>
			<input name="label" required maxlength="40" bind:value={label} />
		</label>
		<label class="check">
			<input type="checkbox" name="isCash" bind:checked={isCash} />
			Cash
		</label>
		<button type="submit" disabled={posting}>Save</button>
	</form>
	{#if error}<p role="alert">{error}</p>{/if}
	<div class="row">
		<form method="post" action="?/movePayment" use:enhance={plain}>
			<input type="hidden" name="id" value={payment.id} />
			<input type="hidden" name="dir" value="up" />
			<button type="submit" class="secondary" disabled={posting || first}>
				Move {payment.label} up
			</button>
		</form>
		<form method="post" action="?/movePayment" use:enhance={plain}>
			<input type="hidden" name="id" value={payment.id} />
			<input type="hidden" name="dir" value="down" />
			<button type="submit" class="secondary" disabled={posting || last}>
				Move {payment.label} down
			</button>
		</form>
		<form method="post" action="?/archivePayment" use:enhance={plain}>
			<input type="hidden" name="id" value={payment.id} />
			<button type="submit" class="secondary" disabled={posting}>Archive {payment.label}</button>
		</form>
	</div>
	{#if archiveError}<p role="alert">{archiveError}</p>{/if}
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
	.check {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		min-height: 44px;
	}
	.grow {
		flex: 1 1 8rem;
	}
	.row input:not([type='hidden']):not([type='checkbox']) {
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
