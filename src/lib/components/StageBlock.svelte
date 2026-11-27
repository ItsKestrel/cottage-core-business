<script lang="ts">
	import StageBlock from './StageBlock.svelte';
	import { inUnit, type PreviewLink, type PreviewLine, type PreviewStage } from '../recipe-stages';
	import { formatQty } from '../units';

	/**
	 * One stage as a recipe card section (mockup option A): chains linked in the first stage come
	 * before it in dashed boxes; a link in a later stage sits inside it, after its rows, with its
	 * stages unnumbered. Used by the editor's Grouped view and the recipe page.
	 */
	type Props = {
		st: PreviewStage;
		/** The recipe's own stage (not one inside a link): the last one reads "Finished". */
		own: boolean;
	};

	let { st, own }: Props = $props();

	const badgeFill = (n: number) => `var(--badge-${((n - 1) % 8) + 1})`;
	/** A chain: a link whose stages are numbered, so it comes before the stage that uses it. */
	const chained = (l: PreviewLink) => l.stages[0]?.number != null;
	const batchesText = (k: number) => `${formatQty(k)} ${k === 1 ? 'batch' : 'batches'}`;
</script>

{#snippet rows(list: PreviewLine[])}
	<ul class="rc-rows no-ctr">
		{#each list as r (r.key)}
			<li class="rc-row">
				<span class="amt">{r.amountText}</span>
				<span class="unit">{r.unitLabel}</span>
				<span class="name">{r.itemName}</span>
				<span></span>
			</li>
		{/each}
	</ul>
{/snippet}

{#each st.links.filter(chained) as link (link.lineKey)}
	<div class="linked" role="group" aria-label="Linked recipe {link.recipeName}">
		<div class="lh">
			<span>
				<span aria-hidden="true">&#128279;</span>
				{link.itemName} &middot; {batchesText(link.batches)}
			</span>
			<a href="/recipes/{link.recipeId}" target="_blank" rel="noopener">
				Edit in its own recipe &rarr;
			</a>
		</div>
		{#each link.stages as inner, i (i)}<StageBlock st={inner} own={false} />{/each}
	</div>
{/each}
{#if st.number !== null}
	<h2 class="rc-section-h stage-h"><span>{st.number} &middot; {st.name}</span></h2>
{:else}
	<h3 class="rc-section-h stage-h sub"><span>{st.name}</span></h3>
{/if}
{#if st.lines.length}{@render rows(st.lines)}{/if}
{#each st.links.filter((l) => !chained(l)) as link (link.lineKey)}
	<div class="linked nested" role="group" aria-label="Linked recipe {link.recipeName}">
		<div class="lh">
			<span>
				<span aria-hidden="true">&#128279;</span>
				{link.amountText}
				{link.unitLabel}
				{link.itemName} &middot; from on hand, or make it:
			</span>
			<a href="/recipes/{link.recipeId}" target="_blank" rel="noopener">
				Edit in its own recipe &rarr;
			</a>
		</div>
		{#each link.stages as inner, i (i)}<StageBlock st={inner} own={false} />{/each}
	</div>
{/each}
{#each st.containers as c (c.number)}
	<h3 class="rc-section-h ctr-h">
		<span>
			<span class="rc-badge" style:--fill={badgeFill(c.number)} aria-hidden="true">{c.number}</span>
			{c.name || c.number}
		</span>
	</h3>
	{#if c.lines.length}{@render rows(c.lines)}{/if}
{/each}
{#if st.steps.length}
	<ol class="rc-steps" start={st.stepStart}>
		{#each st.steps as step, i (i)}<li>{step}</li>{/each}
	</ol>
{/if}
{#if st.output}
	<div class="out">
		{#if own && st.finished}
			Finished &rarr; <b>{st.output.name}</b> &middot; ready to package
		{:else}
			Stores &rarr; <b>{st.output.name}</b> &middot; {inUnit(st.output.unitLabel)}
			{st.output.note ?? ''}
		{/if}
	</div>
{/if}

<style>
	:global(.recipe-card) .stage-h {
		margin-top: 14px;
	}
	:global(.recipe-card) .stage-h.sub {
		margin: 8px 0 2px;
		font-size: 0.75rem;
	}
	:global(.recipe-card) .ctr-h {
		margin: 6px 0 2px;
		font-size: 0.75rem;
		text-transform: none;
		letter-spacing: normal;
	}
	.out {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
		margin: 6px 0 2px;
		padding: 5px 8px;
		border-radius: 6px;
		background: var(--surface-alt);
		color: var(--text);
		font-family: system-ui, sans-serif;
		font-size: 0.8rem;
	}
	.linked {
		margin: 10px 0;
		padding: 2px 10px 8px;
		border: 1px dashed var(--accent);
		border-radius: 8px;
		background: var(--accent-soft);
	}
	/* A linked ingredient inside a later stage: indented under the stage's rows (mockup A). */
	.linked.nested {
		margin: 4px 0 8px 14px;
		padding-bottom: 4px;
	}
	.lh {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		gap: 0.25rem 0.75rem;
		padding-top: 6px;
		color: var(--accent);
		font-family: system-ui, sans-serif;
		font-size: 0.8rem;
	}
	.lh a {
		display: inline-flex;
		align-items: center;
	}
	@media (pointer: coarse) {
		.lh a {
			min-height: 44px;
		}
	}
</style>
