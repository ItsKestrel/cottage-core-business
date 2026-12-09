<script lang="ts">
	import SegRadio from '../../../../lib/components/SegRadio.svelte';
	import { enhance } from '../../../../lib/backend/enhance';
	import type { SubmitFunction } from '$app/forms';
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
		<SegRadio
			name="lot-doing"
			label="What to do"
			options={DOING.map((d) => ({ value: d.id, label: d.label }))}
			bind:value={() => doing, (v) => (doing = v as Doing)}
		/>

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
	/* Only the picked action's form shows; plain CSS, so it works before the script loads. The
	   radios live in SegRadio, so the input selector is global (still bounded by .lot). */
	.lot form[data-do] {
		display: none;
	}
	.lot:has(:global(input[value='moveLot']:checked)) form[data-do='moveLot'],
	.lot:has(:global(input[value='countLot']:checked)) form[data-do='countLot'],
	.lot:has(:global(input[value='toss']:checked)) form[data-do='toss'],
	.lot:has(:global(input[value='giveAway']:checked)) form[data-do='giveAway'] {
		display: flex;
	}
	.alt {
		border: 1px solid var(--border);
		background: var(--surface-alt);
		color: var(--text);
	}
</style>
