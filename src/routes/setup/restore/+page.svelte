<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import { onMount } from 'svelte';
	import RestoreConfirm from '../../../lib/components/RestoreConfirm.svelte';
	import RestoreFromFile from '../../../lib/components/RestoreFromFile.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	let hydrated = $state(false);
	onMount(() => (hydrated = true));

	// One post at a time: every button is disabled while one is in flight.
	let posting = $state(false);
	const busy = $derived(!hydrated || posting);
	const setPosting = (value: boolean) => (posting = value);

	const keep: SubmitFunction = () => {
		posting = true;
		return async ({ update }) => {
			try {
				await update({ reset: false });
			} finally {
				posting = false;
			}
		};
	};

	const confirm = $derived(form?.confirm ?? null);
	const error = $derived(form?.message ?? null);
</script>

<svelte:head><title>Restore from a backup</title></svelte:head>

<p><a class="textlink" href="/setup">Set up a new business instead</a></p>
<h1>Restore from a backup</h1>

<div data-hydrated={hydrated ? 'true' : undefined}>
	<p>
		Bring back a business from a backup. Afterwards, sign in with the username and password from
		that backup.
	</p>

	{#if confirm}
		<RestoreConfirm
			{confirm}
			{busy}
			{hydrated}
			cancelHref="/setup/restore"
			freshInstall
			onposting={setPosting}
		/>
	{/if}
	{#if error}<p role="alert">{error}</p>{/if}

	<h2>Backups found{data.copyConfigured ? ' in the NAS folder and on this server' : ''}</h2>
	{#if data.rows.length === 0}
		<p class="dim">
			No backups found.{#if !data.copyConfigured}
				No NAS folder is set; see "Back up to a NAS" in the README.{/if}
		</p>
	{:else}
		<ul class="list">
			{#each data.rows as r (r.name)}
				<li>
					<span class="when">{r.dateText}</span>
					<span class="kind">
						{r.kindLabel}
						{#if r.onNas}<span class="dim">· on NAS</span>{/if}
					</span>
					<span class="business">{r.businessName || '(no name)'}</span>
					<form method="post" action="?/confirm" use:enhance={keep}>
						<input type="hidden" name="name" value={r.name} />
						<button type="submit" class="secondary" disabled={busy}>Restore…</button>
					</form>
				</li>
			{/each}
		</ul>
	{/if}

	<h2>Or choose a zip file</h2>
	<RestoreFromFile
		endpoint="/setup/restore/upload"
		{busy}
		{posting}
		{hydrated}
		onposting={setPosting}
		confirmSubmit={keep}
	/>
</div>

<style>
	.list {
		list-style: none;
		padding: 0;
	}
	.list li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.25rem 0.75rem;
		padding: 0.5rem 0;
		border-bottom: 1px solid var(--border);
	}
	.list form {
		margin: 0;
	}
	.when {
		min-width: 8.5rem;
	}
	.kind {
		min-width: 7rem;
	}
	.business {
		flex: 1;
		min-width: 7rem;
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
