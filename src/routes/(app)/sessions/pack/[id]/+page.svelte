<script lang="ts">
	import { enhance } from '../../../../../lib/backend/enhance';
	import type { ActionDataOf } from '../../../../../lib/backend/types';
	import type { PageProps } from './$types';

	let { data, form }: PageProps & { form: ActionDataOf<typeof import('./page.backend').actions> } =
		$props();
	const p = $derived(data.pack);
	let busy = $state(false);
	const errs = $derived(
		(form && 'action' in form && form.action === 'void' && 'fields' in form
			? form.fields
			: {}) as Record<string, string>
	);
	const contents = $derived(p.lines.filter((l) => l.kind === 'content'));
	const packaging = $derived(p.lines.filter((l) => l.kind === 'packaging'));
</script>

<svelte:head><title>{p.productName} - Pack</title></svelte:head>

<p><a class="textlink" href="/sessions">Back to Make history</a></p>
<h1>{p.productName}</h1>
<p>
	{p.date} - {p.packedText} - Cost: {p.costText}{#if p.perPackText}
		({p.perPackText} per pack){/if}
	{#if p.costIncomplete}<span class="badge">Cost incomplete</span>{/if}
	{#if p.voided}<span class="badge">Voided: {p.voidReason}</span>{/if}
</p>
<p><a class="textlink" href="/products/{p.productId}">View product</a></p>

{#snippet lineList(lines: typeof p.lines, none: string)}
	{#if lines.length === 0}
		<p>{none}</p>
	{:else}
		<ul>
			{#each lines as l (l.id)}
				<li>
					<a class="textlink" href={l.href}>{l.text}</a>{#if l.costText}
						- {l.costText}{/if}
				</li>
			{/each}
		</ul>
	{/if}
{/snippet}

<section aria-labelledby="contents">
	<h2 id="contents">Contents</h2>
	{@render lineList(contents, 'No contents.')}
</section>

<section aria-labelledby="packaging">
	<h2 id="packaging">Packaging</h2>
	{@render lineList(packaging, 'No packaging.')}
</section>

{#if !p.voided}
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
			{#if errs.pack}<p role="alert">{errs.pack}</p>{/if}
			<button type="submit" disabled={busy}>Void pack</button>
		</form>
	</section>
{/if}
