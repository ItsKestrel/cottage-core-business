<script lang="ts">
	import { enhance } from '$app/forms';
	import SignOutForm from '../../lib/components/SignOutForm.svelte';

	let { data, form } = $props();
</script>

<h1>Locked</h1>
<p>{data.displayName}</p>

<form method="post" use:enhance>
	{#if form?.message}
		<p role="alert">
			{form.message}. {form.remaining}
			{form.remaining === 1 ? 'try' : 'tries'} left.
		</p>
	{/if}
	<label>
		PIN
		<!-- svelte-ignore a11y_autofocus -->
		<input name="pin" type="password" inputmode="numeric" autocomplete="off" autofocus required />
	</label>
	<button type="submit">Unlock</button>
</form>

<SignOutForm label="Sign out instead" />
