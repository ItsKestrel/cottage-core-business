<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	let posting = $state(false);
	const submit: SubmitFunction = () => {
		posting = true;
		return async ({ update }) => {
			try {
				await update();
			} finally {
				posting = false;
			}
		};
	};
</script>

<svelte:head><title>Leave Selling mode</title></svelte:head>

<h1>Leave Selling mode</h1>
<p>{data.displayName} · enter your PIN to leave Selling mode.</p>

<!-- No action: the post keeps this page's ?to= target. -->
<form method="post" use:enhance={submit}>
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
	<div class="acts">
		<button type="submit" disabled={posting}>Leave</button>
		<a class="back" href="/sell">Back to selling</a>
	</div>
</form>

<style>
	.acts {
		display: flex;
		gap: 0.5rem;
		align-items: center;
		flex-wrap: wrap;
	}
	button,
	.back {
		min-height: 44px;
	}
	.back {
		display: flex;
		align-items: center;
		padding: 0 1rem;
		color: var(--text);
	}
</style>
