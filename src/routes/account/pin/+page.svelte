<script lang="ts">
	import { enhance } from '$app/forms';

	let { data, form } = $props();
</script>

<h1>{data.hasPin ? 'Change PIN' : 'Set a PIN'}</h1>

<form method="post" use:enhance>
	{#if form?.message}<p role="alert">{form.message}</p>{/if}
	{#if data.hasPin}
		<label>
			Current password
			<input name="password" type="password" autocomplete="current-password" required />
		</label>
	{/if}
	<label>
		New PIN (4 to 6 digits)
		<input name="pin" type="password" inputmode="numeric" autocomplete="off" required />
	</label>
	<label>
		Confirm PIN
		<input name="confirm" type="password" inputmode="numeric" autocomplete="off" required />
	</label>
	<button type="submit">Save PIN</button>
</form>
