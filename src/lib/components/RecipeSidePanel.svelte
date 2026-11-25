<script lang="ts">
	import type { Snippet } from 'svelte';

	type Props = {
		batch: string;
		perItem: string;
		/**
		 * null when the recipe makes no product. `text` is the money margin, shown when there is no
		 * percent (a zero price); '-' when there is no margin at all.
		 */
		margin: { text: string; percent: string | null; low: boolean } | null;
		/** The whole line, such as "Cost incomplete - Flour can't be costed yet". */
		costIncomplete: string | null;
		warnings: { message: string; href?: string }[];
		/** The editor's live figures: the cost block is announced as it changes. */
		live?: boolean;
		/** Actions under the panel, such as Bake and Edit. */
		children?: Snippet;
	};

	let {
		batch,
		perItem,
		margin,
		costIncomplete,
		warnings,
		live = false,
		children
	}: Props = $props();
</script>

{#snippet warningBoxes()}
	{#each warnings as w, i (i)}
		<div class="w">
			{#if w.href}<a href={w.href}>{w.message}</a>{:else}{w.message}{/if}
		</div>
	{/each}
{/snippet}

<aside class="recipe-side" aria-label="Cost and warnings">
	<div class="panel">
		<div
			class="figures"
			role={live ? 'status' : undefined}
			aria-live={live ? 'polite' : undefined}
			aria-label={live ? 'Recipe cost' : undefined}
		>
			<div class="fig">Batch cost<b>{batch}</b></div>
			<div class="fig">Per item<b>{perItem}</b></div>
			{#if margin}
				<div class="margin" title={margin.percent ? `${margin.text} per item` : undefined}>
					Margin {margin.percent ?? margin.text}
					{#if margin.low}<span class="low">Low margin</span>{/if}
				</div>
			{/if}
			{#if costIncomplete}<div class="w">{costIncomplete}</div>{/if}
			{#if live}{@render warningBoxes()}{/if}
		</div>
		{#if !live && warnings.length}
			<section aria-label="Before you bake">{@render warningBoxes()}</section>
		{/if}
	</div>
	{#if children}<div class="side-actions">{@render children()}</div>{/if}
</aside>

<style>
	.recipe-side {
		font-family: system-ui, sans-serif;
		min-width: 0;
	}
	.panel {
		background: var(--surface-alt);
		border-radius: 8px;
		padding: 14px;
		font-size: 0.875rem;
		color: var(--text);
	}
	.fig + .fig,
	.margin {
		margin-top: 0.5rem;
	}
	.fig b {
		display: block;
		font-size: 1.25rem;
		font-variant-numeric: tabular-nums;
	}
	.low {
		margin-left: 0.25rem;
		padding: 1px 6px;
		border-radius: 3px;
		font-size: 0.75rem;
		font-weight: 700;
		color: var(--warn);
		background: var(--warn-soft);
	}
	.w {
		margin-top: 6px;
		padding: 4px 6px;
		border-radius: 4px;
		color: var(--warn);
		background: var(--warn-soft);
		overflow-wrap: anywhere;
	}
	.w a {
		color: inherit;
	}
	section {
		margin: 0;
	}
	.side-actions {
		margin-top: 1rem;
	}
	@media (pointer: coarse) {
		.w a {
			display: inline-flex;
			align-items: center;
			min-height: 44px;
		}
	}
</style>
