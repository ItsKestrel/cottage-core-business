<script lang="ts">
	import { enhance } from '$app/forms';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	// Only the form that was submitted shows its error and typed value.
	const errorFor = (action: string, id: string, field: string) =>
		form?.action === action && form?.id === id ? form.fields?.[field] : undefined;
	const nameFor = (id: string, saved: string) =>
		form?.action === 'rename' && form?.id === id ? (form.values?.name ?? saved) : saved;
	// Edit forms keep their values on screen after a save.
	const keepValues = () => {
		return ({ update }: { update: (o: { reset: boolean }) => Promise<void> }) =>
			update({ reset: false });
	};
</script>

<svelte:head><title>Expense categories</title></svelte:head>

<p><a class="textlink" href="/settings">Back to Settings</a></p>
<h1>Expense categories</h1>

<ul class="cats">
	{#each data.active as c (c.id)}
		<li>
			<form method="post" action="?/rename" use:enhance={keepValues} class="row">
				<input type="hidden" name="id" value={c.id} />
				<label>
					<span class="sr">Name of {c.name}</span>
					<input name="name" required maxlength="40" value={nameFor(c.id, c.name)} />
				</label>
				<button type="submit">Save</button>
			</form>
			{#if errorFor('rename', c.id, 'name')}
				<p role="alert">{errorFor('rename', c.id, 'name')}</p>
			{/if}
			{#if c.systemKind}
				<p class="dim">Used for stock purchases</p>
			{:else}
				<form method="post" action="?/archive" use:enhance>
					<input type="hidden" name="id" value={c.id} />
					<button type="submit" class="secondary">Archive {c.name}</button>
				</form>
			{/if}
			{#if errorFor('archive', c.id, 'category')}
				<p role="alert">{errorFor('archive', c.id, 'category')}</p>
			{/if}
		</li>
	{/each}
</ul>

<h2>Add a category</h2>
<form method="post" action="?/add" use:enhance>
	<label>
		Name
		<input
			name="name"
			required
			maxlength="40"
			value={form?.action === 'add' ? (form.values?.name ?? '') : ''}
		/>
	</label>
	{#if form?.action === 'add' && form.fields?.name}<p role="alert">{form.fields.name}</p>{/if}
	<button type="submit">Add</button>
</form>

{#if data.archived.length}
	<details>
		<summary class="textlink">Archived ({data.archived.length})</summary>
		<ul class="cats">
			{#each data.archived as c (c.id)}
				<li>
					<span>{c.name}</span>
					<form method="post" action="?/restore" use:enhance>
						<input type="hidden" name="id" value={c.id} />
						<button type="submit" class="secondary">Restore {c.name}</button>
					</form>
					{#if errorFor('restore', c.id, 'category')}
						<p role="alert">{errorFor('restore', c.id, 'category')}</p>
					{/if}
				</li>
			{/each}
		</ul>
	</details>
{/if}

<style>
	.cats {
		list-style: none;
		padding: 0;
	}
	.cats li {
		padding: 0.5rem 0;
		border-bottom: 1px solid var(--border);
	}
	.row {
		display: flex;
		gap: 0.5rem;
		align-items: flex-end;
	}
	.row label {
		flex: 1;
		margin: 0;
	}
	.row input:not([type='hidden']) {
		width: 100%;
	}
	.dim {
		color: var(--text-dim);
		margin: 0.25rem 0;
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
	summary {
		cursor: pointer;
	}
</style>
