<script lang="ts">
	import '../../../../lib/recipe-card.css';
	import { enhance } from '../../../../lib/backend/enhance';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import PhotoField from '../../../../lib/components/PhotoField.svelte';
	import RecipeSidePanel from '../../../../lib/components/RecipeSidePanel.svelte';
	import StageBlock from '../../../../lib/components/StageBlock.svelte';
	import { withBack } from '../../../../lib/back-link';
	import { toast } from '../../../../lib/toast.svelte';
	import { platform } from '../../../../lib/impl/platform';
	import type { ActionDataOf } from '../../../../lib/backend/types';
	import type { PageProps } from './$types';

	let { data, form }: PageProps & { form: ActionDataOf<typeof import('./page.backend').actions> } =
		$props();

	let hydrated = $state(false);
	onMount(() => {
		hydrated = true;
	});
	// Read while working: keep the screen on where the browser allows.
	onMount(() => platform.keepAwake());

	// After a save: say so once, then drop ?saved=1 so a reload doesn't repeat it.
	onMount(() => {
		if (!data.saved) return;
		const messages = data.warnings.map((w) => w.message);
		toast.show(
			messages.length
				? { message: 'Recipe saved - check before baking', details: messages, tone: 'warning' }
				: { message: 'Recipe saved', tone: 'info' }
		);
		const url = new URL(page.url.href);
		url.searchParams.delete('saved');
		goto(url, { state: page.state, shallow: true, replace: true });
	});

	const warnings = $derived(
		data.warnings.map((w) => ({
			message: w.message,
			href: w.kind === 'conversion' ? `/inventory/${w.itemId}/edit` : undefined
		}))
	);
</script>

<svelte:head><title>{data.recipe.name}</title></svelte:head>

<p><a class="textlink" href="/recipes">Back to Recipes</a></p>

<div class="recipe-page" data-hydrated={hydrated ? 'true' : undefined}>
	<div class="recipe-card">
		<div class="rc-head">
			<div>
				<div class="rc-title">
					<h1>{data.recipe.name}</h1>
					{#if data.recipe.archived}<span class="rc-tag">Archived</span>{/if}
				</div>
				<p class="rc-meta">
					{data.recipe.category
						? `${data.recipe.category.name}${data.recipe.category.archived ? ' (archived)' : ''} · `
						: ''}Makes {data.recipe.yieldCount}
				</p>
			</div>
		</div>

		<section class="by-stage" aria-label="Recipe by stage">
			{#each data.stages as st, i (i)}<StageBlock {st} own />{/each}
		</section>

		{#if data.extras.length}
			<section aria-labelledby="extras-h">
				<h2 class="rc-section-h" id="extras-h"><span>Extras</span></h2>
				<ul class="rc-rows no-ctr">
					{#each data.extras as r, i (i)}
						<li class="rc-row">
							<span class="amt"></span><span class="unit"></span>
							<span class="name">{r.description} <small>{r.perText}</small></span>
							<span class="cost">{r.costText}</span>
						</li>
					{/each}
				</ul>
			</section>
		{/if}

		{#if data.recipe.notes}
			<section aria-labelledby="notes-h">
				<h2 class="rc-section-h" id="notes-h"><span>Notes</span></h2>
				<p class="rc-notes">{data.recipe.notes}</p>
			</section>
		{/if}
	</div>

	<RecipeSidePanel
		batch={data.batchText}
		perItem={data.perItemText}
		costIncomplete={data.costIncompleteText}
		{warnings}
	>
		<a class="btn make" href={withBack(`/make/${data.recipe.id}`, `/recipes/${data.recipe.id}`)}>
			Make
		</a>

		<div class="actions">
			<a class="btn" href="/recipes/{data.recipe.id}/edit">Edit</a>
			{#if data.recipe.archived}
				<form method="post" action="?/restore" use:enhance>
					<button type="submit" class="alt">Restore</button>
				</form>
			{:else}
				<form method="post" action="?/archive" use:enhance>
					<button type="submit" class="alt">Archive</button>
				</form>
			{/if}
		</div>

		<div class="photo">
			<PhotoField
				src={data.recipe.hasPhoto ? `/recipes/${data.recipe.id}/photo` : null}
				alt="Photo of {data.recipe.name}"
				error={form && 'photoError' in form ? form.photoError : null}
			/>
		</div>
	</RecipeSidePanel>
</div>

<style>
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		margin-top: 0.75rem;
	}
	.btn {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		padding: 0 1rem;
		border: 1px solid var(--border);
		border-radius: 6px;
		text-decoration: none;
		color: var(--text);
		font-weight: 600;
	}
	.make {
		justify-content: center;
		background: var(--accent);
		border-color: var(--accent);
		color: var(--accent-text);
	}
	.alt {
		background: var(--accent-soft);
		color: var(--text);
	}
	.photo {
		margin-top: 0.75rem;
	}
	.photo :global(h2) {
		margin: 0 0 0.5rem;
		font-size: 1rem;
	}
	.photo :global(input[type='file']) {
		width: 100%;
		max-width: 100%;
	}
</style>
