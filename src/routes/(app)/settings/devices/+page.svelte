<script lang="ts">
	import { enhance } from '$app/forms';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head><title>Devices</title></svelte:head>

<a class="back" href="/settings">← Settings</a>
<h1>Devices</h1>
<p class="dim">Lost a phone? Sign it out here.</p>

<ul class="card">
	{#each data.sessions as s (s.id)}
		<li>
			<div class="who">
				<strong>{s.deviceLabel}</strong>
				{#if s.current}<span class="dim">· This device</span>{/if}
				<div class="dim">{s.displayName} ({s.username}) · Last active {s.lastActive}</div>
			</div>
			<form method="post" action="?/signOut" use:enhance>
				<input type="hidden" name="sessionId" value={s.id} />
				<button type="submit" class="secondary">Sign out</button>
			</form>
		</li>
	{/each}
</ul>

{#if data.connected.length}
	<h2>Connected devices</h2>
	<p class="dim">These keep a copy of everything and work without signal.</p>
	<ul class="card">
		{#each data.connected as d (d.id)}
			<li>
				<div class="who">
					<strong>{d.label}</strong>
					<div class="dim">
						{d.displayName} ({d.username}) · {d.lastSync
							? `Last synced ${d.lastSync}`
							: 'Not synced yet'}
					</div>
				</div>
				<form method="post" action="?/disconnect" use:enhance>
					<input type="hidden" name="deviceId" value={d.id} />
					<button type="submit" class="secondary">Disconnect</button>
				</form>
			</li>
		{/each}
	</ul>
{/if}

<style>
	.back {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
	}
	.card {
		list-style: none;
		margin: 0 0 0.75rem;
		padding: 0 0.8rem;
		border: 1px solid var(--border);
		border-radius: 10px;
		background: var(--bg);
	}
	.card li {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 0.5rem;
		min-height: 44px;
		padding: 0.5rem 0;
		border-bottom: 1px solid var(--border);
	}
	.card li:last-child {
		border-bottom: 0;
	}
	.who {
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.dim {
		color: var(--text-dim);
	}
	.secondary {
		background: var(--surface-alt);
		color: var(--text);
		border: 1px solid var(--border);
	}
</style>
