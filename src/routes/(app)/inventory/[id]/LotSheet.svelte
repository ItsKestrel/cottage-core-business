<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import Sheet from '../../../../lib/components/Sheet.svelte';
	import type { PageData } from './$types';

	type Lot = NonNullable<PageData['made']>['lots'][number];
	type Doing = 'moveLot' | 'countLot' | 'toss' | 'giveAway';

	let {
		lot,
		busy,
		errs,
		typed,
		onsubmit,
		onclose
	}: {
		lot: Lot;
		/** A lot post is in flight; the buttons wait for it. */
		busy: boolean;
		/** This lot's field errors from its last failed post, by action. */
		errs: (action: string) => Record<string, string>;
		/** What that failed post typed, by action, so a no-JS reload shows it again. */
		typed: (action: string) => Record<string, string>;
		onsubmit: (action: string) => SubmitFunction;
		onclose: () => void;
	} = $props();

	const DOING: { id: Doing; label: string }[] = [
		{ id: 'moveLot', label: 'Move' },
		{ id: 'countLot', label: 'Count' },
		{ id: 'toss', label: 'Toss' },
		{ id: 'giveAway', label: 'Give away' }
	];
	const LOCATIONS = [
		{ id: 'pantry', label: 'Pantry' },
		{ id: 'fridge', label: 'Fridge' },
		{ id: 'freezer', label: 'Freezer' }
	];

	const failed = () => DOING.find((d) => Object.keys(errs(d.id)).length > 0)?.id;
	// A failed post comes back on its own form. The picker is CSS-driven, so it works without JavaScript.
	// svelte-ignore state_referenced_locally
	let doing = $state<Doing>(failed() ?? 'moveLot');
	$effect(() => {
		const f = failed();
		if (f) doing = f;
	});
</script>

<Sheet
	title="{lot.amountText} · Made {lot.date}{lot.byName
		? ` by ${lot.byName}`
		: ''} · {lot.locationText}"
	open
	{onclose}
>
	<div class="lot">
		<div class="seg" role="radiogroup" aria-label="What to do">
			{#each DOING as d (d.id)}
				<label>
					<input type="radio" name="lot-doing" value={d.id} bind:group={doing} />
					<span>{d.label}</span>
				</label>
			{/each}
		</div>

		<form data-do="moveLot" method="post" action="?/moveLot" use:enhance={onsubmit('moveLot')}>
			<input type="hidden" name="lotId" value={lot.id} />
			<label>
				To
				<select name="to">
					{#each LOCATIONS as loc (loc.id)}
						<option value={loc.id} selected={loc.id === (typed('moveLot').to ?? lot.location)}>
							{loc.label}
						</option>
					{/each}
				</select>
			</label>
			{#each Object.values(errs('moveLot')) as msg (msg)}<p role="alert">{msg}</p>{/each}
			<button type="submit" disabled={busy}>Move</button>
		</form>

		<form data-do="countLot" method="post" action="?/countLot" use:enhance={onsubmit('countLot')}>
			<input type="hidden" name="lotId" value={lot.id} />
			<label>
				How much is left?
				<input
					name="qty"
					inputmode="decimal"
					autocomplete="off"
					required
					value={typed('countLot').qty ?? ''}
				/>
			</label>
			{#each Object.values(errs('countLot')) as msg (msg)}<p role="alert">{msg}</p>{/each}
			<button type="submit" disabled={busy}>Save count</button>
		</form>

		{#each [{ id: 'toss', label: 'Toss' }, { id: 'giveAway', label: 'Give away' }] as w (w.id)}
			<form data-do={w.id} method="post" action="?/{w.id}" use:enhance={onsubmit(w.id)}>
				<input type="hidden" name="lotId" value={lot.id} />
				<label>
					Why?
					<input name="reason" autocomplete="off" value={typed(w.id).reason ?? ''} />
				</label>
				{#each Object.values(errs(w.id)) as msg (msg)}<p role="alert">{msg}</p>{/each}
				<button type="submit" disabled={busy}>{w.label}</button>
			</form>
		{/each}

		{#if lot.kit}
			<form method="post" action="?/returnLot" use:enhance={onsubmit('returnLot')}>
				<input type="hidden" name="lotId" value={lot.id} />
				{#each Object.values(errs('returnLot')) as msg (msg)}<p role="alert">{msg}</p>{/each}
				<button type="submit" class="alt" disabled={busy}>Return to stock</button>
			</form>
		{/if}

		<button type="button" class="alt" onclick={onclose}>Cancel</button>
	</div>
</Sheet>

<style>
	.lot {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}
	.lot form {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		margin: 0;
	}
	/* Only the picked action's form shows; plain CSS, so it works before the script loads. */
	.lot form[data-do] {
		display: none;
	}
	.lot:has(input[value='moveLot']:checked) form[data-do='moveLot'],
	.lot:has(input[value='countLot']:checked) form[data-do='countLot'],
	.lot:has(input[value='toss']:checked) form[data-do='toss'],
	.lot:has(input[value='giveAway']:checked) form[data-do='giveAway'] {
		display: flex;
	}
	.seg {
		display: flex;
		gap: 0.25rem;
	}
	.seg label {
		position: relative;
		display: flex;
		flex: 1;
		min-height: 44px;
		margin: 0;
		background: var(--surface-alt);
		color: var(--text);
		border: 1px solid var(--border);
		border-radius: 6px;
		font-weight: 600;
	}
	.seg label input {
		position: absolute;
		opacity: 0;
		inset: 0;
		width: 100%;
		min-height: 0;
		margin: 0;
	}
	.seg label span {
		flex: 1;
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 0 0.25rem;
		text-align: center;
		border-radius: 5px;
	}
	.seg label:has(input:checked) {
		background: var(--accent);
		color: var(--accent-text);
		border-color: var(--accent);
	}
	.seg label:has(input:focus-visible) {
		outline: 2px solid var(--accent-2);
		outline-offset: 2px;
	}
	.alt {
		border: 1px solid var(--border);
		background: var(--surface-alt);
		color: var(--text);
	}
</style>
