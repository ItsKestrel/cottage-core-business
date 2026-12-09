<script lang="ts">
	import { enhance as formEnhance } from '$app/forms';

	/** The till's figure, and a form to correct the starting cash and the count. */
	let {
		till,
		action,
		title = 'Till',
		error = null,
		saved = false,
		enhance = formEnhance
	}: {
		till: {
			lines: { label: string; text: string }[];
			note: string | null;
			startInput: string;
			countedInput: string;
			changedText: string | null;
			/** For a day's till: which day the form corrects. */
			day?: string;
		};
		/** The form action's URL. */
		action: string;
		title?: string;
		error?: string | null;
		saved?: boolean;
		/** The page's `enhance`, for pages whose actions run on a backend. */
		enhance?: typeof formEnhance;
	} = $props();

	let saving = $state(false);
</script>

<section class="card till" aria-labelledby="till-h">
	<h2 id="till-h">{title}</h2>
	{#each till.lines as l (l.label)}
		<div class="ln" class:total={l.label === 'Expected'}>
			<span>{l.label}</span><span>{l.text}</span>
		</div>
	{/each}
	{#if till.note}<p class="dim note">{till.note}</p>{/if}
	<form
		method="post"
		{action}
		use:enhance={() => {
			saving = true;
			return async ({ update }) => {
				try {
					await update({ reset: false });
				} finally {
					saving = false;
				}
			};
		}}
	>
		{#if till.day}<input type="hidden" name="day" value={till.day} />{/if}
		<!-- What the form was drawn with: only an amount changed here is written. -->
		<input type="hidden" name="startWas" value={till.startInput} />
		<input type="hidden" name="countedWas" value={till.countedInput} />
		<div class="fields">
			<label>
				Started with
				<input name="start" value={till.startInput} inputmode="decimal" autocomplete="off" />
			</label>
			<label>
				Counted
				<input name="counted" value={till.countedInput} inputmode="decimal" autocomplete="off" />
			</label>
		</div>
		{#if error}<p role="alert">{error}</p>{:else if saved}<p role="status">Till saved</p>{/if}
		<button type="submit" class="btn alt" disabled={saving}>Save till</button>
	</form>
	{#if till.changedText}<p class="dim note">{till.changedText}</p>{/if}
</section>

<style>
	.card {
		min-width: 0;
		border: 1px solid var(--border);
		border-radius: 10px;
		padding: 0.6rem 0.8rem;
		background: var(--bg);
	}
	h2 {
		margin: 0 0 0.25rem;
		font-size: 1rem;
	}
	.ln {
		display: flex;
		justify-content: space-between;
		gap: 0.5rem;
		padding: 0.3rem 0;
		border-bottom: 1px solid var(--border);
		font-variant-numeric: tabular-nums;
	}
	.ln.total {
		font-weight: 700;
	}
	.note {
		margin: 0.4rem 0 0;
	}
	form {
		margin-top: 0.6rem;
	}
	.fields {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(8rem, 1fr));
		gap: 0.5rem;
		margin-bottom: 0.5rem;
	}
	label {
		display: grid;
		gap: 0.2rem;
	}
	p {
		margin: 0 0 0.5rem;
	}
</style>
