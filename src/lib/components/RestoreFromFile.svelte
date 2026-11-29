<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import { tick } from 'svelte';

	let {
		endpoint,
		busy,
		posting,
		hydrated,
		onposting,
		confirmSubmit
	}: {
		/** The chunk upload endpoint, e.g. /settings/backup/upload. */
		endpoint: string;
		busy: boolean;
		posting: boolean;
		hydrated: boolean;
		onposting: (posting: boolean) => void;
		/** Enhances the ?/confirm post sent once the file is uploaded. */
		confirmSubmit: SubmitFunction;
	} = $props();

	const CHUNK_BYTES = 8 * 1024 * 1024;

	// Sent in 8 MB slices, then confirmed like a saved backup.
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
		onposting(true);
		uploadError = null;
		progress = 0;
		const id = newUploadId();
		const total = Math.max(1, Math.ceil(file.size / CHUNK_BYTES));
		try {
			for (let index = 0; index < total; index++) {
				const slice = file.slice(index * CHUNK_BYTES, (index + 1) * CHUNK_BYTES);
				const res = await fetch(`${endpoint}?id=${id}&index=${index}&total=${total}`, {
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
			onposting(false);
			return;
		}
		onposting(false);
		uploadId = id;
		await tick();
		confirmUpload?.requestSubmit();
	}
</script>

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
<form method="post" action="?/confirm" use:enhance={confirmSubmit} bind:this={confirmUpload} hidden>
	<input type="hidden" name="uploadId" value={uploadId} />
</form>

<style>
	.actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem;
		margin: 0.5rem 0;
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
