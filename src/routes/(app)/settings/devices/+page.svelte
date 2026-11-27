<script lang="ts">
	import { enhance } from '$app/forms';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head><title>Devices</title></svelte:head>

<h1>Devices</h1>
<p><a href="/settings">Back to settings</a></p>
<p class="dim">Lost a phone? Sign it out here. If you use Tailscale, remove it there too.</p>

<ul class="devices">
	{#each data.sessions as s (s.id)}
		<li>
			<div>
				<strong>{s.deviceLabel}</strong>
				{#if s.current}<span class="dim">· This device</span>{/if}
				<div class="dim">{s.displayName} ({s.username}) · Last active {s.lastActive}</div>
			</div>
			<form method="post" action="?/signOut" use:enhance>
				<input type="hidden" name="sessionId" value={s.id} />
				<button type="submit">Sign out</button>
			</form>
		</li>
	{/each}
</ul>

<style>
	.devices {
		list-style: none;
		padding: 0;
	}
	.devices li {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 0.5rem;
		border-bottom: 1px solid var(--border);
		padding: 0.75rem 0;
	}
	.dim {
		color: var(--text-dim);
	}
</style>
