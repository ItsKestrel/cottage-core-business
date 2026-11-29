<script lang="ts">
	import { enhance } from '$app/forms';

	let { form } = $props();
	// svelte-ignore state_referenced_locally
	let timezone = $state(form?.values?.timezone || 'UTC');
	let editingTz = $state(false);
	$effect(() => {
		if (!form?.values?.timezone) timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
	});
</script>

<h1>Set up your business</h1>

<nav class="choice" aria-label="Welcome">
	<span aria-current="page">Set up a new business</span>
	<a class="textlink" href="/setup/restore">Restore from a backup</a>
</nav>

<form method="post" use:enhance>
	{#if form?.fields?.setup}<p role="alert">{form.fields.setup}</p>{/if}

	<label>
		Business name
		<input name="businessName" required value={form?.values?.businessName ?? ''} />
	</label>
	{#if form?.fields?.businessName}<p role="alert">{form.fields.businessName}</p>{/if}

	<label>
		Your name
		<input name="displayName" required value={form?.values?.displayName ?? ''} />
	</label>
	{#if form?.fields?.displayName}<p role="alert">{form.fields.displayName}</p>{/if}

	<label>
		Username
		<input name="username" autocomplete="username" required value={form?.values?.username ?? ''} />
	</label>
	{#if form?.fields?.username}<p role="alert">{form.fields.username}</p>{/if}

	<label>
		Password
		<input name="password" type="password" autocomplete="new-password" required />
	</label>
	{#if form?.fields?.password}<p role="alert">{form.fields.password}</p>{/if}

	<label>
		PIN (4 to 6 digits)
		<input name="pin" type="password" inputmode="numeric" autocomplete="off" required />
	</label>
	{#if form?.fields?.pin}<p role="alert">{form.fields.pin}</p>{/if}

	<label>
		Currency
		<input name="currency" value={form?.values?.currency ?? 'USD'} maxlength="3" required />
	</label>
	{#if form?.fields?.currency}<p role="alert">{form.fields.currency}</p>{/if}

	{#if editingTz}
		<label>
			Time zone
			<input name="timezone" bind:value={timezone} />
		</label>
	{:else}
		<input type="hidden" name="timezone" value={timezone} />
		<p>
			Time zone: {timezone} <button type="button" onclick={() => (editingTz = true)}>Change</button>
		</p>
	{/if}
	{#if form?.fields?.timezone}<p role="alert">{form.fields.timezone}</p>{/if}

	<button type="submit">Create account</button>
</form>

<style>
	.choice {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem 1.5rem;
		margin: 0.5rem 0 1rem;
	}
	.choice [aria-current] {
		font-weight: 600;
	}
</style>
