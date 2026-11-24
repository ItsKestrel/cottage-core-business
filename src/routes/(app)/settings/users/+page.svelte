<script lang="ts">
	import { enhance } from '$app/forms';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
</script>

<svelte:head><title>Users</title></svelte:head>

<h1>Users</h1>
<p><a href="/settings">Back to settings</a></p>

{#if form?.fields?.user}<p role="alert">{form.fields.user}</p>{/if}

<ul class="users">
	{#each data.users as user (user.id)}
		<li>
			<strong>{user.displayName}</strong> <span class="dim">({user.username})</span>
			<div class="dim">
				{user.role} · {user.hasPin ? 'PIN set' : 'No PIN yet'} · {user.disabled
					? 'Disabled'
					: 'Active'}
			</div>
			{#if !user.disabled}
				<form method="post" action="?/resetPassword" use:enhance class="row">
					<input type="hidden" name="userId" value={user.id} />
					<input
						name="password"
						type="password"
						autocomplete="new-password"
						placeholder="New password"
						aria-label="New password for {user.displayName}"
						required
					/>
					<button type="submit">Reset password</button>
				</form>
				{#if form?.userId === user.id && form?.fields?.password}
					<p role="alert">{form.fields.password}</p>
				{/if}
				<form method="post" action="?/disable" use:enhance>
					<input type="hidden" name="userId" value={user.id} />
					<button type="submit">Disable</button>
				</form>
			{/if}
		</li>
	{/each}
</ul>

<h2>Add a user</h2>
<p class="dim">They set their own PIN the first time they sign in.</p>
<form method="post" action="?/create" use:enhance>
	<label>
		Username
		<input name="username" autocomplete="off" required value={form?.values?.username ?? ''} />
	</label>
	{#if form?.fields?.username}<p role="alert">{form.fields.username}</p>{/if}
	<label>
		Display name
		<input name="displayName" required value={form?.values?.displayName ?? ''} />
	</label>
	{#if form?.fields?.displayName}<p role="alert">{form.fields.displayName}</p>{/if}
	<label>
		Password
		<input name="password" type="password" autocomplete="new-password" required />
	</label>
	{#if form?.fields?.password && !form?.userId}<p role="alert">{form.fields.password}</p>{/if}
	<label>
		Role
		<select name="role">
			<option value="helper" selected={form?.values?.role !== 'owner'}>Helper</option>
			<option value="owner" selected={form?.values?.role === 'owner'}>Owner</option>
		</select>
	</label>
	<button type="submit">Add user</button>
</form>

<style>
	.users {
		list-style: none;
		padding: 0;
	}
	.users li {
		border-bottom: 1px solid var(--border);
		padding: 0.75rem 0;
	}
	.dim {
		color: var(--text-dim);
	}
	.row {
		display: flex;
		gap: 0.5rem;
		margin: 0.5rem 0;
	}
	.row input {
		flex: 1;
	}
</style>
