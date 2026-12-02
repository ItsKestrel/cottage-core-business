<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { onMount } from 'svelte';
	import RestoreConfirm from '../../../../lib/components/RestoreConfirm.svelte';
	import RestoreFromFile from '../../../../lib/components/RestoreFromFile.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	let hydrated = $state(false);
	onMount(() => (hydrated = true));

	// One post at a time: every button is disabled while one is in flight or a backup runs.
	let posting = $state(false);
	const busy = $derived(!hydrated || posting || data.running);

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

	// The redirect points at the new backup's download, which the browser saves in place.
	const downloadNow: SubmitFunction = () => {
		posting = true;
		return async ({ result, update }) => {
			try {
				if (result.type === 'redirect') {
					window.location.href = result.location;
					await invalidateAll();
				} else await update({ reset: false });
			} finally {
				posting = false;
			}
		};
	};

	const confirm = $derived(form?.confirm ?? null);
	const setPosting = (value: boolean) => (posting = value);

	const errorFor = (...actions: string[]) =>
		form?.message && actions.includes(form.action ?? '') ? form.message : null;
</script>

<svelte:head><title>Backup</title></svelte:head>

<a class="back" href="/settings">← Settings</a>
<header class="head">
	<h1>Backup</h1>
	<div class="actions">
		<form method="post" action="?/backup" use:enhance={keep}>
			<button type="submit" disabled={busy}>Back up now</button>
		</form>
		<form method="post" action="?/downloadNow" use:enhance={downloadNow}>
			<button type="submit" class="secondary" disabled={busy}>Download</button>
		</form>
	</div>
</header>

<div data-hydrated={hydrated ? 'true' : undefined}>
	{#if data.running}
		<p class="dim" role="status">
			Backing up… <a class="textlink" href="/settings/backup">Refresh</a>
		</p>
	{/if}
	{#if errorFor('backup')}<p role="alert">{errorFor('backup')}</p>{/if}
	{#if form?.action === 'backup' && form.ok}<p role="status">Backup saved.</p>{/if}

	{#if confirm}
		<RestoreConfirm
			{confirm}
			{busy}
			{hydrated}
			cancelHref="/settings/backup"
			onposting={setPosting}
		/>
	{/if}
	{#if errorFor('confirm', 'restore')}<p role="alert">{errorFor('confirm', 'restore')}</p>{/if}

	<div class="tiles">
		<div class="tile" class:failed={!data.last.ok} data-testid="last-backup">
			<span class="label">Last backup</span>
			<strong>
				{data.last.text}{#if data.last.when && data.last.ok}
					✓{/if}
			</strong>
			{#if data.last.copy}
				<span class="sub">{data.last.copy}{data.last.copy === 'Copied to NAS' ? ' ✓' : ''}</span>
			{/if}
			{#if data.last.failure}<span class="sub" role="alert">{data.last.failure}</span>{/if}
		</div>
		<div class="tile">
			<span class="label">Schedule</span>
			<strong>Daily at 3:00 AM</strong>
			<span class="sub">Last 14 kept</span>
		</div>
		<div class="tile">
			<span class="label">Saved</span>
			<strong>{data.savedCount}</strong>
			{#if data.newestSizeText}<span class="sub">Newest {data.newestSizeText}</span>{/if}
		</div>
	</div>

	<h2>Saved backups</h2>
	{#snippet restoreForm(name: string)}
		<form method="post" action="?/confirm" use:enhance={keep}>
			<input type="hidden" name="name" value={name} />
			<button type="submit" class="secondary" disabled={busy}>Restore…</button>
		</form>
	{/snippet}
	{#if data.rows.length === 0}
		<p class="dim">No saved backups yet.</p>
	{:else}
		<table class="saved">
			<thead>
				<tr><th>When</th><th>Kind</th><th>Size</th><th><span class="sr">Actions</span></th></tr>
			</thead>
			<tbody>
				{#each data.rows as r (r.name)}
					<tr>
						<td>{r.dateText}</td>
						<td>
							{r.kindLabel}{#if r.onNas}<span class="dim"> · NAS</span>{/if}
						</td>
						<td class="dim">{r.sizeText}</td>
						<td class="row-actions">
							<a class="textlink" href="/settings/backup/download/{r.name}" download>Download</a>
							{@render restoreForm(r.name)}
						</td>
					</tr>
				{/each}
			</tbody>
		</table>
		<ul class="list">
			{#each data.rows as r (r.name)}
				<li>
					<span class="when">{r.dateText}</span>
					<span class="kind">
						{r.kindLabel}
						{#if r.onNas}<span class="dim">· NAS</span>{/if}
					</span>
					<span class="size dim">{r.sizeText}</span>
					<span class="row-actions">
						<a class="textlink" href="/settings/backup/download/{r.name}" download>Download</a>
						{@render restoreForm(r.name)}
					</span>
				</li>
			{/each}
		</ul>
	{/if}

	<details>
		<summary>Restore from a file</summary>
		<RestoreFromFile
			endpoint="/settings/backup/upload"
			{busy}
			{posting}
			{hydrated}
			onposting={setPosting}
			confirmSubmit={keep}
		/>
	</details>

	<details>
		<summary>Where backups are kept</summary>
		<p class="dim">
			In the app's data volume ({data.localDir}){#if data.copyDir}
				and copied to {data.copyDir}{/if}.
		</p>
		{#if !data.copyConfigured}
			<p class="dim">
				No NAS folder is set, so backups stay on this server only. See "Back up to a NAS" in the
				README.
			</p>
		{/if}
	</details>
</div>

<style>
	.back {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
	}
	.head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem 1rem;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem;
	}
	.actions form,
	.row-actions form {
		margin: 0;
	}
	.actions button,
	.row-actions button,
	.row-actions a {
		min-height: 44px;
	}
	.row-actions a {
		display: inline-flex;
		align-items: center;
	}
	.tiles {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 0.75rem;
		margin: 1rem 0;
	}
	.tile {
		display: flex;
		flex-direction: column;
		gap: 0.15rem;
		padding: 0.75rem;
		border: 1px solid var(--border);
		border-radius: 8px;
		background: var(--surface-alt);
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.tile .label,
	.tile .sub {
		font-size: 0.85rem;
		color: var(--text-dim);
	}
	.tile strong {
		font-size: 1.15rem;
	}
	.tile.failed strong,
	.tile.failed .sub[role='alert'] {
		color: var(--warn);
	}
	.saved {
		width: 100%;
		border-collapse: collapse;
	}
	.saved th,
	.saved td {
		text-align: left;
		padding: 0.4rem 0.5rem;
		border-bottom: 1px solid var(--border);
	}
	.saved td.row-actions {
		display: table-cell;
		text-align: right;
		white-space: nowrap;
	}
	.saved td.row-actions > * {
		vertical-align: middle;
		display: inline-flex;
		margin-left: 0.75rem;
	}
	.sr {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
	}
	.list {
		display: none;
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
	.when {
		min-width: 8.5rem;
	}
	.kind {
		flex: 1;
		min-width: 7rem;
	}
	.list .row-actions {
		display: flex;
		align-items: center;
		gap: 0.75rem;
	}
	details {
		margin: 1rem 0;
	}
	details :global(input[type='file']) {
		min-height: 44px;
	}
	summary {
		display: flex;
		align-items: center;
		min-height: 44px;
		cursor: pointer;
	}
	.dim {
		color: var(--text-dim);
	}
	.secondary {
		background: var(--surface-alt);
		color: var(--text);
		border: 1px solid var(--border);
	}
	@media (max-width: 639.98px) {
		.tiles {
			grid-template-columns: 1fr;
		}
		.saved {
			display: none;
		}
		.list {
			display: block;
		}
	}
</style>
