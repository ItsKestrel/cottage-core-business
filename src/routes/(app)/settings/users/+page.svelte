<script lang="ts">
	import { enhance } from '$app/forms';
	import { AREAS, AREA_HINTS, AREA_LABELS } from '../../../../lib/areas';
	import ListRows from '../../../../lib/components/ListRows.svelte';
	import ListSheet from '../../../../lib/components/ListSheet.svelte';
	import { createListSheet } from '../../../../lib/components/list-sheet.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	// svelte-ignore state_referenced_locally
	const sheet = createListSheet({
		addAction: 'create',
		items: () => data.items,
		selected: data.selected,
		adding: data.adding,
		form
	});

	/** The ticked areas: Selling alone at first, or what a failed post sent back. */
	const ticked = $derived(sheet.typed('create')?.areas?.split(',') ?? ['selling']);
</script>

<svelte:head><title>Users</title></svelte:head>

<a class="back" href="/settings">← Settings</a>
<h1>Users</h1>

<ListSheet
	title={sheet.adding ? 'Add a user' : (sheet.current?.name ?? '')}
	open={sheet.open}
	onclose={sheet.close}
>
	{#if sheet.adding}
		<p class="dim">They set their own PIN the first time they sign in.</p>
		<form method="post" action="?/create" use:enhance={sheet.submit}>
			<label>
				Username
				<input
					name="username"
					autocomplete="off"
					required
					value={sheet.typed('create')?.username ?? ''}
				/>
			</label>
			{#if sheet.errorFor('create', 'username', null)}<p role="alert">
					{sheet.errorFor('create', 'username', null)}
				</p>{/if}
			<label>
				Display name
				<input name="displayName" required value={sheet.typed('create')?.displayName ?? ''} />
			</label>
			{#if sheet.errorFor('create', 'displayName', null)}<p role="alert">
					{sheet.errorFor('create', 'displayName', null)}
				</p>{/if}
			<label>
				Password
				<input name="password" type="password" autocomplete="new-password" required />
			</label>
			{#if sheet.errorFor('create', 'password', null)}<p role="alert">
					{sheet.errorFor('create', 'password', null)}
				</p>{/if}
			<fieldset class="areas">
				<legend>Can open</legend>
				{#each AREAS as a (a)}
					<label class="check">
						<input type="checkbox" name="areas" value={a} checked={ticked.includes(a)} />
						<span>{AREA_LABELS[a]} <span class="dim">{AREA_HINTS[a]}</span></span>
					</label>
				{/each}
			</fieldset>
			{#if sheet.errorFor('create', 'areas', null)}<p role="alert">
					{sheet.errorFor('create', 'areas', null)}
				</p>{/if}
			<button type="submit" disabled={sheet.posting}>Add user</button>
		</form>
	{:else if sheet.current}
		<dl class="facts">
			<dt>Display name</dt>
			<dd>{sheet.current.name}</dd>
			<dt>Username</dt>
			<dd>{sheet.current.username}</dd>
			<dt>Can open</dt>
			<dd>{sheet.current.areas}</dd>
		</dl>
		{#if sheet.current.canDisable}
			<form method="post" action="?/resetPassword" use:enhance={sheet.submit}>
				<input type="hidden" name="userId" value={sheet.current.id} />
				<label>
					New password
					<input name="password" type="password" autocomplete="new-password" required />
				</label>
				{#if sheet.errorFor('resetPassword', 'password')}<p role="alert">
						{sheet.errorFor('resetPassword', 'password')}
					</p>{/if}
				<button type="submit" disabled={sheet.posting}>Reset password</button>
			</form>
			<div class="actions">
				<form method="post" action="?/disable" use:enhance={sheet.submit}>
					<input type="hidden" name="userId" value={sheet.current.id} />
					<button type="submit" class="secondary" disabled={sheet.posting}>Disable</button>
				</form>
			</div>
			{#if sheet.errorFor('disable', 'user')}<p role="alert">
					{sheet.errorFor('disable', 'user')}
				</p>{/if}
		{/if}
	{/if}
</ListSheet>

<ListRows
	{sheet}
	items={data.items}
	archived={data.archived}
	addLabel="+ add user"
	archivedLabel="Disabled"
/>

<style>
	.back {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
	}
	.dim {
		color: var(--text-dim);
	}
	.areas {
		border: 0;
		padding: 0;
		margin: 0 0 0.75rem;
	}
	.areas legend {
		padding: 0;
		margin-bottom: 0.25rem;
	}
	.areas .check {
		margin: 0;
	}
	.facts {
		display: grid;
		grid-template-columns: auto 1fr;
		gap: 0.25rem 0.75rem;
		margin: 0 0 0.75rem;
	}
	.facts dt {
		color: var(--text-dim);
	}
	.facts dd {
		margin: 0;
		overflow-wrap: anywhere;
	}
</style>
