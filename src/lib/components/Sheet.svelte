<script lang="ts">
	import { tick, type Snippet } from 'svelte';

	let {
		title,
		open,
		onclose,
		autofocus = true,
		children
	}: {
		title: string;
		open: boolean;
		onclose: () => void;
		/** Put the cursor in the first field when it opens; off where the keyboard would cover content. */
		autofocus?: boolean;
		children: Snippet;
	} = $props();

	let sheet = $state<HTMLElement>();
	const titleId = `sheet-${Math.random().toString(36).slice(2, 8)}`;

	// A sheet that opens puts the cursor in its first field.
	// While open, Escape closes it wherever focus is, and closing hands focus back to what opened it.
	$effect(() => {
		if (!open) return;
		const opener = document.activeElement as HTMLElement | null;
		const onkey = (e: KeyboardEvent) => {
			// Escape that a date picker or an input method already used must not close the sheet.
			if (e.key === 'Escape' && !e.defaultPrevented && !e.isComposing) onclose();
		};
		window.addEventListener('keydown', onkey);
		if (autofocus)
			tick().then(() =>
				sheet?.querySelector<HTMLElement>('input:not([type=hidden]), select, textarea')?.focus()
			);
		return () => {
			window.removeEventListener('keydown', onkey);
			if (opener?.isConnected) opener.focus();
		};
	});
</script>

{#if open}
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<div class="sheet-wrap" onclick={(e) => e.target === e.currentTarget && onclose()}>
		<div class="sheet" role="dialog" aria-modal="true" aria-labelledby={titleId} bind:this={sheet}>
			<h2 id={titleId}>{title}</h2>
			{@render children()}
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
	}
	h2 {
		margin: 0 0 0.75rem;
		font-size: 1.1rem;
	}
	@media (min-width: 640px) {
		.sheet-wrap {
			align-items: center;
		}
		.sheet {
			border-radius: 12px;
		}
	}
</style>
