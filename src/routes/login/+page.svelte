<script lang="ts">
	import { enhance } from '$app/forms';

	let { data, form } = $props();
	// Bound, so a username typed before the page's script loads survives hydration.
	// svelte-ignore state_referenced_locally
	let username = $state(form?.username ?? '');
</script>

<h1>Sign in</h1>

{#if data.insecureHttp}
	<p role="alert">
		This address isn't secure, so sign-in can't work here. Open the app using its https:// address,
		or ask the person who set it up to set ALLOW_INSECURE_HTTP=true.
	</p>
{/if}
{#if data.restored}
	<p class="warning" role="status">Restored the backup from {data.restored}. Sign in again.</p>
{/if}
{#if data.reason === 'pin'}
	<p role="alert">Too many wrong PINs. Sign in with your password.</p>
{/if}

<form method="post" use:enhance>
	{#if form?.message}<p role="alert">{form.message}</p>{/if}
	<label>
		Username
		<input name="username" autocomplete="username" required bind:value={username} />
	</label>
	<label>
		Password
		<input name="password" type="password" autocomplete="current-password" required />
	</label>
	<button type="submit">Sign in</button>
</form>
