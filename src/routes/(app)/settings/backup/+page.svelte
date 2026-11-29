<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { onMount, tick } from 'svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const CHUNK_BYTES = 8 * 1024 * 1024;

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
	let confirmText = $state('');
	// a different backup to confirm starts with an empty field; a failed try at the same one keeps it
	let confirmKey = '';
	$effect(() => {
		const key = confirm ? `${confirm.name ?? ''}|${confirm.uploadId ?? ''}` : '';
		if (key !== confirmKey) {
			confirmKey = key;
			confirmText = '';
		}
	});

	let restoring = $state(false);
	const restore: SubmitFunction = () => {
		posting = true;
		restoring = true;
		return async ({ update }) => {
			try {
				await update({ reset: false });
			} finally {
				posting = false;
				restoring = false;
			}
		};
	};

	// Restore from a file: sent in 8 MB slices, then confirmed like a saved backup.
	let file = $state<File | null>(null);
	let uploadId = $state('');
	let progress = $state<number | null>(null);
	let uploadError = $state<string | null>(null);
	let confirmUpload: HTMLFormElement | undefined = $state();

	function newUploadId(): string {
		const bytes = crypto.getRandomValues(new Uint8Array(16));
		return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
	}

	async function upload() {
		if (!file || posting) return;
		posting = true;
		uploadError = null;
		progress = 0;
		const id = newUploadId();
		const total = Math.max(1, Math.ceil(file.size / CHUNK_BYTES));
		try {
			for (let index = 0; index < total; index++) {
				const slice = file.slice(index * CHUNK_BYTES, (index + 1) * CHUNK_BYTES);
				const res = await fetch(`/settings/backup/upload?id=${id}&index=${index}&total=${total}`, {
					method: 'POST',
					headers: { 'content-type': 'application/octet-stream' },
					body: slice
				});
				if (!res.ok) {
					const body = (await res.json().catch(() => null)) as { message?: string } | null;
					throw new Error(body?.message ?? `Upload failed (${res.status})`);
				}
				progress = Math.round(((index + 1) / total) * 100);
			}
		} catch (e) {
			uploadError = e instanceof Error ? e.message : String(e);
			progress = null;
			posting = false;
			return;
		}
		posting = false;
		uploadId = id;
		await tick();
		confirmUpload?.requestSubmit();
	}

	const errorFor = (...actions: string[]) =>
		form?.message && actions.includes(form.action ?? '') ? form.message : null;
</script>

<svelte:head><title>Backup</title></svelte:head>

<p><a class="textlink" href="/settings">Back to Settings</a></p>
<h1>Backup</h1>

<div data-hydrated={hydrated ? 'true' : undefined}>
	<p data-testid="last-backup">
		{#if data.last.when}
			Last backup: {data.last.when}
			{#if data.last.ok}✓{/if}
			{#if data.last.copy}<span class="sep">
					{data.last.copy}{data.last.copy === 'Copied to NAS' ? ' ✓' : ''}
				</span>{/if}
		{:else}
			No backups yet.
		{/if}
	</p>
	{#if data.last.failure}<p role="alert">{data.last.failure}</p>{/if}

	{#if data.running}
		<p class="dim" role="status">
			Backing up… <a class="textlink" href="/settings/backup">Refresh</a>
		</p>
	{/if}

	<div class="actions">
		<form method="post" action="?/backup" use:enhance={keep}>
			<button type="submit" disabled={busy}>Back up now</button>
		</form>
		<form method="post" action="?/downloadNow" use:enhance={downloadNow}>
			<button type="submit" class="secondary" disabled={busy}>Download a backup now</button>
		</form>
	</div>
	{#if errorFor('backup')}<p role="alert">{errorFor('backup')}</p>{/if}
	{#if form?.action === 'backup' && form.ok}<p role="status">Backup saved.</p>{/if}

	{#if confirm}
		<section class="confirm" aria-labelledby="confirm-title">
			<h2 id="confirm-title">Restore this backup?</h2>
			<dl>
				<dt>Date</dt>
				<dd>{confirm.dateText}</dd>
				<dt>Kind</dt>
				<dd>{confirm.kindLabel}</dd>
				<dt>Business</dt>
				<dd>{confirm.businessName || '(no name)'}</dd>
				<dt>Receipts</dt>
				<dd>{confirm.receipts}</dd>
				<dt>Photos</dt>
				<dd>{confirm.photos}</dd>
			</dl>
			<p class="warning">
				This replaces everything in the app with this backup. Your current data is backed up first,
				so you can undo this from the list. Everyone will be signed out.
			</p>
			<p>Phones selling offline will need to sign in again; their waiting sales then sync.</p>
			<form method="post" action="?/restore" use:enhance={restore}>
				{#if !hydrated}<button type="submit" class="guard" disabled tabindex="-1" aria-hidden="true"
					></button>{/if}
				{#if confirm.name}<input type="hidden" name="name" value={confirm.name} />{/if}
				{#if confirm.uploadId}<input type="hidden" name="uploadId" value={confirm.uploadId} />{/if}
				<label>
					Type RESTORE to confirm
					<input
						name="confirmText"
						autocomplete="off"
						autocapitalize="characters"
						spellcheck="false"
						bind:value={confirmText}
					/>
				</label>
				<div class="actions">
					<button type="submit" disabled={busy || confirmText !== 'RESTORE'}>Restore</button>
					<a class="textlink" href="/settings/backup">Cancel</a>
				</div>
			</form>
			{#if restoring}<p class="dim" role="status">Restoring… this can take a minute.</p>{/if}
		</section>
	{/if}
	{#if errorFor('confirm', 'restore')}<p role="alert">{errorFor('confirm', 'restore')}</p>{/if}

	<h2>Saved backups</h2>
	{#if data.rows.length === 0}
		<p class="dim">No saved backups yet.</p>
	{:else}
		<ul class="list">
			{#each data.rows as r (r.name)}
				<li>
					<span class="when">{r.dateText}</span>
					<span class="kind">
						{r.kindLabel}
						{#if r.onNas}<span class="dim">· on NAS</span>{/if}
					</span>
					<span class="size dim">{r.sizeText}</span>
					<span class="row-actions">
						<a class="textlink" href="/settings/backup/download/{r.name}" download>Download</a>
						<form method="post" action="?/confirm" use:enhance={keep}>
							<input type="hidden" name="name" value={r.name} />
							<button type="submit" class="secondary" disabled={busy}>Restore…</button>
						</form>
					</span>
				</li>
			{/each}
		</ul>
	{/if}

	<h2>Restore from a file</h2>
	<div class="actions">
		<input
			type="file"
			accept=".zip,application/zip"
			aria-label="Backup zip file"
			disabled={!hydrated || posting}
			onchange={(e) => {
				file = e.currentTarget.files?.[0] ?? null;
				uploadError = null;
				progress = null;
			}}
		/>
		<button type="button" class="secondary" disabled={busy || !file} onclick={upload}>
			Restore…
		</button>
	</div>
	{#if progress !== null}
		<p class="dim" role="status">
			Uploading… {progress}%
			<progress max="100" value={progress}></progress>
		</p>
	{/if}
	{#if uploadError}<p role="alert">{uploadError}</p>{/if}
	<form method="post" action="?/confirm" use:enhance={keep} bind:this={confirmUpload} hidden>
		<input type="hidden" name="uploadId" value={uploadId} />
	</form>

	<h2>Where backups are kept</h2>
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
	<p class="dim">Daily backups run at 3:00 AM and the last 14 are kept.</p>
</div>

<style>
	.actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem;
		margin: 0.5rem 0;
	}
	.actions form {
		margin: 0;
	}
	.sep {
		margin-left: 1rem;
	}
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
	.when {
		min-width: 8.5rem;
	}
	.kind {
		flex: 1;
		min-width: 7rem;
	}
	.row-actions {
		display: flex;
		align-items: center;
		gap: 0.75rem;
	}
	.row-actions form {
		margin: 0;
	}
	.confirm {
		border: 1px solid var(--border);
		border-radius: 8px;
		padding: 0.75rem 1rem;
		margin: 1rem 0;
	}
	.confirm dl {
		display: grid;
		grid-template-columns: max-content 1fr;
		gap: 0.25rem 1rem;
	}
	.confirm dd {
		margin: 0;
	}
	.guard {
		display: none;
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
