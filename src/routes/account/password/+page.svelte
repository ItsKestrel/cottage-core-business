<script lang="ts">
	import { enhance } from '$app/forms';

	let { form } = $props();
</script>

<svelte:head><title>Change password</title></svelte:head>

<h1>Change password</h1>

{#if form?.changed}
	<p role="status">Password changed. Other devices will need to sign in again.</p>
	<p><a href="/">Back to Home</a></p>
{:else}
	<form method="post" use:enhance>
		{#if form?.message}<p role="alert">{form.message}</p>{/if}
		<label>
			Current password
			<input name="current" type="password" autocomplete="current-password" required />
		</label>
		<label>
			New password (at least 8 characters)
			<input name="password" type="password" autocomplete="new-password" required />
		</label>
		<label>
			New password again
			<input name="confirm" type="password" autocomplete="new-password" required />
		</label>
		<button type="submit">Change password</button>
	</form>
{/if}
