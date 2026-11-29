<script module lang="ts">
	export type RestoreDetails = {
		name: string | null;
		uploadId: string | null;
		dateText: string;
		kindLabel: string;
		businessName: string;
		receipts: number;
		photos: number;
	};
</script>

<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';

	let {
		confirm,
		busy,
		hydrated,
		cancelHref,
		freshInstall = false,
		onposting
	}: {
		confirm: RestoreDetails;
		busy: boolean;
		hydrated: boolean;
		cancelHref: string;
		/** Nothing to back up first, so the confirmation doesn't promise it. */
		freshInstall?: boolean;
		onposting: (posting: boolean) => void;
	} = $props();

	let confirmText = $state('');
	// a different backup to confirm starts with an empty field; a failed try at the same one keeps it
	let confirmKey = '';
	$effect(() => {
		const key = `${confirm.name ?? ''}|${confirm.uploadId ?? ''}`;
		if (key !== confirmKey) {
			confirmKey = key;
			confirmText = '';
		}
	});

	let restoring = $state(false);
	const restore: SubmitFunction = () => {
		onposting(true);
		restoring = true;
		return async ({ update }) => {
			try {
				await update({ reset: false });
			} finally {
				onposting(false);
				restoring = false;
			}
		};
	};
</script>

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
		{#if freshInstall}
			This replaces everything in the app with this backup. Everyone will be signed out.
		{:else}
			This replaces everything in the app with this backup. Your current data is backed up first, so
			you can undo this from the list. Everyone will be signed out.
		{/if}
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
			<a class="textlink" href={cancelHref}>Cancel</a>
		</div>
	</form>
	{#if restoring}<p class="dim" role="status">Restoring… this can take a minute.</p>{/if}
</section>

<style>
	.actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem;
		margin: 0.5rem 0;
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
</style>
