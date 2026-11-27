<script lang="ts">
	import { seller } from '../offline/seller.svelte';

	let { label = 'Sign out', quiet = false }: { label?: string; quiet?: boolean } = $props();

	let form: HTMLFormElement;
	let confirming = $state(false);
	const n = $derived(seller.entries.length);

	// Sales still on this device stay there and sync after the next sign-in here, so signing out
	// loses nothing, but it should never happen by surprise.
	function submit(e: SubmitEvent) {
		if (seller.entries.length === 0) return;
		e.preventDefault();
		confirming = true;
	}
</script>

<form method="post" action="/logout" class:quiet bind:this={form} onsubmit={submit}>
	<button type="submit" class:quiet>{label}</button>
</form>

{#if confirming}
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<div
		class="sheet-wrap"
		onclick={(e) => e.target === e.currentTarget && (confirming = false)}
		onkeydown={(e) => e.key === 'Escape' && (confirming = false)}
	>
		<div class="sheet" role="dialog" aria-modal="true" aria-label="Sign out">
			<p>
				{n}
				{n === 1 ? "sale on this device hasn't synced" : "sales on this device haven't synced"}.
				They'll sync after you sign in again here. Sign out?
			</p>
			<div class="acts">
				<!-- form.submit() skips the submit handler, so this posts. -->
				<button type="button" onclick={() => form.submit()}>Sign out</button>
				<button type="button" class="plain" onclick={() => (confirming = false)}>Cancel</button>
			</div>
		</div>
	</div>
{/if}

<style>
	.sheet-wrap {
		position: fixed;
		inset: 0;
		z-index: 40;
		display: flex;
		align-items: flex-end;
		justify-content: center;
		background: rgb(0 0 0 / 0.3);
	}
	.sheet {
		width: 100%;
		max-width: 28rem;
		max-height: 90vh;
		overflow-y: auto;
		box-sizing: border-box;
		padding: 1rem 1rem calc(1rem + env(safe-area-inset-bottom));
		border-radius: 12px 12px 0 0;
		background: var(--bg);
		color: var(--text);
		box-shadow: 0 -4px 14px rgb(0 0 0 / 0.12);
		text-align: left;
	}
	.sheet p {
		margin: 0;
	}
	.acts {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		margin-top: 0.75rem;
	}
	.acts button {
		min-height: 44px;
	}
	.plain {
		background: var(--surface-alt);
		color: var(--text);
	}
	@media (min-width: 640px) {
		.sheet-wrap {
			align-items: center;
		}
		.sheet {
			border-radius: 12px;
		}
	}
	@media (min-width: 900px) {
		form.quiet {
			display: contents;
		}
		button.quiet {
			width: 100%;
			text-align: left;
			background: transparent;
			color: var(--text);
			border: 0;
		}
	}
</style>
