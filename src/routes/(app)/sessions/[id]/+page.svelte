<script lang="ts">
	import { enhance } from '../../../../lib/backend/enhance';
	import type { ActionDataOf } from '../../../../lib/backend/types';
	import type { PageProps } from './$types';

	let { data, form }: PageProps & { form: ActionDataOf<typeof import('./page.backend').actions> } =
		$props();
	const s = $derived(data.session);
	let busy = $state(false);
	const errs = $derived(
		(form && 'action' in form && form.action === 'void' && 'fields' in form
			? form.fields
			: {}) as Record<string, string>
	);
</script>

<svelte:head><title>{s.recipeName} - Make session</title></svelte:head>

<p><a class="textlink" href="/sessions">Back to Make history</a></p>
<h1>{s.recipeName}</h1>
<p>
	{s.date} - Stage: {s.stageText} - Cost: {s.costText}{s.byName ? ` · Made by ${s.byName}` : ''}
	{#if s.costIncomplete}<span class="badge">Cost incomplete</span>{/if}
	{#if s.voided}<span class="badge">Voided: {s.voidReason}</span>{/if}
</p>
{#if s.parentSessionId}
	<p>Made inside <a class="textlink" href="/sessions/{s.parentSessionId}">another session</a></p>
{/if}

<section aria-labelledby="lines">
	<h2 id="lines">Lines</h2>
	{#if s.lines.length === 0}
		<p>No lines.</p>
	{:else}
		<ul>
			{#each s.lines as l (l.id)}
				<li>
					{#if l.stage}{l.stage} -
					{/if}{l.text}{#if l.costText}
						- {l.costText}{/if}{#if l.took}<br /><span class="took">{l.took}</span>{/if}
				</li>
			{/each}
		</ul>
	{/if}
</section>

<section aria-labelledby="made">
	<h2 id="made">Lots made</h2>
	{#if s.lots.length === 0}
		<p>Nothing stored.</p>
	{:else}
		<ul>
			{#each s.lots as l (l.id)}
				<li>
					<a class="textlink" href="/inventory/{l.itemId}#lot-{l.id}">{l.itemName}</a>
					- {l.madeText}{#if l.costText}
						- {l.costText}{/if}
				</li>
			{/each}
		</ul>
	{/if}
</section>

{#if s.children.length}
	<section aria-labelledby="inside">
		<h2 id="inside">Made inside it</h2>
		<ul>
			{#each s.children as c (c.id)}
				<li>
					<a class="textlink" href="/sessions/{c.id}">{c.recipeName}</a> - {c.stageText}
					{#if c.voided}<span class="badge">Voided</span>{/if}
				</li>
			{/each}
		</ul>
	</section>
{/if}

{#if !s.voided}
	<section aria-labelledby="void">
		<h2 id="void">Void</h2>
		<form
			method="post"
			action="?/void"
			use:enhance={() => {
				busy = true;
				return async ({ update }) => {
					await update({ reset: false });
					busy = false;
				};
			}}
		>
			<label>
				Reason
				<input name="reason" autocomplete="off" required />
			</label>
			{#if errs.reason}<p role="alert">{errs.reason}</p>{/if}
			{#if errs.session}<p role="alert">{errs.session}</p>{/if}
			<button type="submit" disabled={busy}>Void session</button>
		</form>
	</section>
{/if}

<style>
	.took {
		color: var(--text-dim);
		font-size: 0.9em;
	}
</style>
