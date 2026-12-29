<!-- Locks the screen. On the web a plain form, so the page fully reloads and its data is dropped. -->
<script lang="ts">
	import { platform } from '../impl/platform';
	import { makeReturnOf } from '../return-to';

	let {
		class: className = undefined,
		onsubmit = undefined
	}: {
		class?: string;
		/** May stop the lock by preventing the form's default. */
		onsubmit?: (e: SubmitEvent) => void;
	} = $props();
</script>

{#if platform.lock}
	<button
		type="button"
		class={className}
		onclick={() => platform.lock?.(makeReturnOf(location.pathname, location.search))}
	>
		Lock
	</button>
{:else}
	<form method="post" action="/lock" {onsubmit}>
		<button type="submit" class={className}>Lock</button>
	</form>
{/if}
