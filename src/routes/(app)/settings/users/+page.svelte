<script lang="ts">
	import { enhance } from '$app/forms';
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
			<label>
				Role
				<select name="role">
					<option value="helper" selected={sheet.typed('create')?.role !== 'owner'}>Helper</option>
					<option value="owner" selected={sheet.typed('create')?.role === 'owner'}>Owner</option>
				</select>
			</label>
			<button type="submit" disabled={sheet.posting}>Add user</button>
		</form>
	{:else if sheet.current}
		<dl class="facts">
			<dt>Display name</dt>
			<dd>{sheet.current.name}</dd>
			<dt>Username</dt>
			<dd>{sheet.current.username}</dd>
			<dt>Role</dt>
			<dd>{sheet.current.detail}</dd>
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
