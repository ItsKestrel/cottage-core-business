<script lang="ts">
	import { deserialize, enhance } from '$app/forms';
	import type { Dimension } from '../../../../../lib/units';

	let {
		name,
		from,
		to,
		gramsPerCup,
		gramsPerEach,
		onclose
	}: {
		name: string;
		from: Dimension;
		to: Dimension;
		gramsPerCup: string;
		gramsPerEach: string;
		onclose: () => void;
	} = $props();

	const WORDS: Record<string, string> = { mass: 'weight', volume: 'volume', count: 'count' };
	const OPTIONS: { id: Dimension; label: string }[] = [
		{ id: 'count', label: 'Count' },
		{ id: 'mass', label: 'Weight' },
		{ id: 'volume', label: 'Volume' }
	];

	// svelte-ignore state_referenced_locally
	let target = $state<Dimension>(to);
	// svelte-ignore state_referenced_locally
	let cup = $state(gramsPerCup);
	// svelte-ignore state_referenced_locally
	let each = $state(gramsPerEach);

	// Which weights the switch needs: a cup's weight when volume is on either side, one's
	// weight when count is. Weight to weight needs neither.
	const needsCup = $derived(from === 'volume' || target === 'volume');
	const needsEach = $derived(from === 'count' || target === 'count');

	let preview = $state<{ converted: boolean; text: string } | null>(null);
	let problem = $state<string | null>(null);
	let busy = $state(false);

	// Asks the server what the switch would do, a moment after the last keystroke.
	let seq = 0;
	$effect(() => {
		const body = new FormData();
		body.set('dimension', target);
		body.set('gramsPerCup', cup);
		body.set('gramsPerEach', each);
		const mine = ++seq;
		preview = null;
		problem = null;
		const timer = setTimeout(async () => {
			try {
				const res = await fetch('?/measurePreview', {
					method: 'POST',
					body,
					headers: { 'x-sveltekit-action': 'true' }
				});
				const result = deserialize(await res.text());
				if (mine !== seq) return;
				if (result.type === 'success' && result.data && 'preview' in result.data)
					preview = result.data.preview as { converted: boolean; text: string };
				else if (result.type === 'failure' && result.data && 'fields' in result.data)
					problem = Object.values(result.data.fields as Record<string, string>)[0] ?? null;
				else problem = "Couldn't check that. Try again.";
			} catch {
				if (mine === seq) problem = "Couldn't check that. Try again.";
			}
		}, 300);
		return () => clearTimeout(timer);
	});

	function pick(d: Dimension) {
		if (d === from) onclose();
		else target = d;
	}
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div
	class="sheet-wrap"
	onclick={(e) => e.target === e.currentTarget && onclose()}
	onkeydown={(e) => e.key === 'Escape' && onclose()}
>
	<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="measure-h">
		<h2 id="measure-h">Measure {name} by {WORDS[target]}?</h2>
		<form
			method="post"
			action="?/changeMeasure"
			use:enhance={() => {
				busy = true;
				return async ({ result, update }) => {
					// The switch went through: the sheet is done, then the page reloads.
					if (result.type === 'redirect') onclose();
					await update();
					busy = false;
				};
			}}
		>
			<input type="hidden" name="dimension" value={target} />
			<div class="seg" role="group" aria-label="Measure by">
				{#each OPTIONS as o (o.id)}
					<button
						type="button"
						aria-pressed={target === o.id}
						disabled={o.id === from}
						onclick={() => pick(o.id)}
					>
						{o.label}
					</button>
				{/each}
			</div>
			<label class:gone={!needsCup}>
				<span class="lbl">1 cup of {name} weighs (g)</span>
				<input
					name="gramsPerCup"
					inputmode="decimal"
					autocomplete="off"
					placeholder="Don't know"
					bind:value={cup}
				/>
			</label>
			<label class:gone={!needsEach}>
				<span class="lbl">One {name} weighs (g)</span>
				<input
					name="gramsPerEach"
					inputmode="decimal"
					autocomplete="off"
					placeholder="Don't know"
					bind:value={each}
				/>
			</label>
			<div class="note" aria-live="polite">
				{#if problem}
					<p role="alert">{problem}</p>
				{:else if preview}
					<p class:warnbox={!preview.converted}>{preview.text}</p>
				{/if}
			</div>
			<div class="acts">
				<button type="submit" class="btn" disabled={busy || !preview}>
					{preview?.converted === false ? 'Switch anyway' : `Switch to ${WORDS[target]}`}
				</button>
				<button type="button" class="btn alt" onclick={onclose}>Cancel</button>
			</div>
		</form>
	</div>
</div>

<style>
	.sheet-wrap {
		position: fixed;
		inset: 0;
		z-index: 40;
		display: flex;
		align-items: flex-end;
		justify-content: center;
		background: rgb(0 0 0 / 0.3);
	}
	.sheet {
		width: 100%;
		max-width: 28rem;
		max-height: 90vh;
		overflow-y: auto;
		box-sizing: border-box;
		padding: 1rem 1rem calc(1rem + env(safe-area-inset-bottom));
		border-radius: 12px 12px 0 0;
		background: var(--bg);
		color: var(--text);
		box-shadow: 0 -4px 14px rgb(0 0 0 / 0.12);
	}
	h2 {
		margin: 0 0 0.75rem;
		font-size: 1.1rem;
	}
	.seg {
		display: flex;
		gap: 0.25rem;
		margin-bottom: 0.75rem;
	}
	.seg button {
		flex: 1;
		min-height: 44px;
		background: var(--surface-alt);
		color: var(--text);
		border: 1px solid var(--border);
		border-radius: 6px;
		font-weight: 600;
	}
	.seg button[aria-pressed='true'] {
		background: var(--accent);
		color: var(--accent-text);
		border-color: var(--accent);
	}
	label {
		display: block;
		margin-bottom: 0.75rem;
	}
	label.gone {
		display: none;
	}
	label input {
		display: block;
		width: 100%;
		box-sizing: border-box;
	}
	.note {
		min-height: 3rem;
		color: var(--text-dim);
	}
	.note p {
		margin: 0;
	}
	.warnbox {
		padding: 0.5rem 0.75rem;
		border: 1px solid var(--warn);
		border-radius: 6px;
		color: var(--text);
	}
	.acts {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		margin-top: 0.75rem;
	}
	.btn {
		min-height: 44px;
		padding: 0 1rem;
		border: 1px solid var(--accent);
		border-radius: 6px;
		background: var(--accent);
		color: var(--accent-text);
		font-weight: 600;
	}
	.btn.alt {
		background: var(--surface-alt);
		color: var(--text);
		border-color: var(--border);
	}
	.btn:disabled {
		opacity: 0.6;
	}
	@media (min-width: 640px) {
		.sheet-wrap {
			align-items: center;
		}
		.sheet {
			border-radius: 12px;
		}
	}
</style>
