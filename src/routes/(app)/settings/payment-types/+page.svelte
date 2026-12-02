<script lang="ts">
	import { applyAction, enhance, type SubmitFunction } from '$app/forms';
	import { goto, invalidateAll } from '$app/navigation';
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import ListSheet from '../../../../lib/components/ListSheet.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	type Failure = {
		action: string;
		id: string | null;
		fields: Record<string, string>;
		values: Record<string, string>;
	};

	let hydrated = $state(false);
	let offline = $state<'ready' | 'unavailable' | null>(null);
	onMount(() => {
		hydrated = true;
		offline = isSecureContext && 'serviceWorker' in navigator ? 'ready' : 'unavailable';
	});

	// The last failed post; it shows in the open sheet (or by its archived row) until the sheet closes.
	// svelte-ignore state_referenced_locally
	let err = $state.raw<Failure | null>(form && 'fields' in form ? (form as Failure) : null);
	// Which sheet is open: from ?item= / ?add=1, or a failed post without JavaScript.
	// svelte-ignore state_referenced_locally
	let openId = $state<string | null>(
		data.selected ??
			(err && err.action !== 'addPayment' && data.items.some((i) => i.id === err?.id)
				? err.id
				: null)
	);
	// svelte-ignore state_referenced_locally
	let adding = $state(data.adding || err?.action === 'addPayment');

	const current = $derived(data.items.find((i) => i.id === openId) ?? null);
	const index = $derived(data.items.findIndex((i) => i.id === openId));
	const open = $derived(adding || !!current);

	function close() {
		openId = null;
		adding = false;
		err = null;
		if (page.url.search) goto(page.url.pathname, { replace: true, reset: false });
	}
	// A plain click opens the sheet in place; modified clicks keep the link's own behaviour.
	function pick(e: MouseEvent, id: string | null) {
		if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
		e.preventDefault();
		err = null;
		openId = id;
		adding = id === null;
	}

	// One post at a time. Success closes the sheet and reloads; a failure keeps it open with the message.
	let posting = $state(false);
	const submit: SubmitFunction = () => {
		posting = true;
		return async ({ result }) => {
			try {
				if (result.type === 'failure') err = result.data as Failure;
				else if (result.type === 'success') {
					openId = null;
					adding = false;
					err = null;
					await invalidateAll();
				} else await applyAction(result);
			} finally {
				posting = false;
			}
		};
	};
	const errorFor = (action: string, field: string, id: string | null = openId) =>
		err?.action === action && (err.id ?? null) === id ? err.fields[field] : undefined;
	const typed = (action: string) => (err?.action === action ? err.values : undefined);
</script>

<svelte:head><title>Payment types</title></svelte:head>

<a class="back" href="/settings">← Settings</a>
<h1>Payment types</h1>

{#if offline}
	<p class="dim" data-testid="offline-status">
		Offline selling:
		{offline === 'ready'
			? 'Ready on this device'
			: 'Not available at this address - it needs HTTPS (see the README).'}
	</p>
{/if}

<ListSheet title={adding ? 'Add a payment type' : (current?.name ?? '')} {open} onclose={close}>
	{#if adding}
		<form method="post" action="?/addPayment" use:enhance={submit}>
			<label>
				Name
				<input name="label" required maxlength="40" value={typed('addPayment')?.label ?? ''} />
			</label>
			{#if errorFor('addPayment', 'label', null)}<p role="alert">
					{errorFor('addPayment', 'label', null)}
				</p>{/if}
			<label class="check">
				<input
					type="checkbox"
					name="isCash"
					checked={typed('addPayment') ? 'isCash' in typed('addPayment')! : false}
				/>
				Cash (counts change)
			</label>
			<button type="submit" disabled={posting}>Add</button>
		</form>
	{:else if current}
		<form method="post" action="?/renamePayment" use:enhance={submit}>
			<input type="hidden" name="id" value={current.id} />
			<label>
				Name
				<input
					name="label"
					required
					maxlength="40"
					value={typed('renamePayment')?.label ?? current.name}
				/>
			</label>
			{#if errorFor('renamePayment', 'label')}<p role="alert">
					{errorFor('renamePayment', 'label')}
				</p>{/if}
			<label class="check">
				<input
					type="checkbox"
					name="isCash"
					checked={typed('renamePayment') ? 'isCash' in typed('renamePayment')! : current.isCash}
				/>
				Cash (counts change)
			</label>
			<button type="submit" disabled={posting}>Save</button>
		</form>
		<div class="actions">
			{#if index > 0}
				<form method="post" action="?/movePayment" use:enhance={submit}>
					<input type="hidden" name="id" value={current.id} />
					<input type="hidden" name="dir" value="up" />
					<button type="submit" class="secondary" disabled={posting}>Move up</button>
				</form>
			{/if}
			{#if index < data.items.length - 1}
				<form method="post" action="?/movePayment" use:enhance={submit}>
					<input type="hidden" name="id" value={current.id} />
					<input type="hidden" name="dir" value="down" />
					<button type="submit" class="secondary" disabled={posting}>Move down</button>
				</form>
			{/if}
			<form method="post" action="?/archivePayment" use:enhance={submit}>
				<input type="hidden" name="id" value={current.id} />
				<button type="submit" class="secondary" disabled={posting}>Archive</button>
			</form>
		</div>
		{#if errorFor('archivePayment', 'paymentType')}<p role="alert">
				{errorFor('archivePayment', 'paymentType')}
			</p>{/if}
	{/if}
</ListSheet>

{#if hydrated || !open}
	<ul class="card">
		{#each data.items as item (item.id)}
			<li>
				<a class="item" href="?item={item.id}" onclick={(e) => pick(e, item.id)}>
					<span class="name">{item.name}</span>
					<span class="detail">{item.detail}</span>
					<span class="chev" aria-hidden="true">›</span>
				</a>
			</li>
		{/each}
		<li>
			<a class="addrow" href="?add=1" onclick={(e) => pick(e, null)}>+ add payment type</a>
		</li>
	</ul>

	{#if data.archived.length}
		<details>
			<summary>Archived ({data.archived.length})</summary>
			<ul class="card">
				{#each data.archived as item (item.id)}
					<li class="archived">
						<span class="name">{item.name}</span>
						<form method="post" action="?/restorePayment" use:enhance={submit}>
							<input type="hidden" name="id" value={item.id} />
							<button
								type="submit"
								class="secondary"
								aria-label="Restore {item.name}"
								disabled={posting}
							>
								Restore
							</button>
						</form>
						{#if errorFor('restorePayment', 'label', item.id)}<p role="alert">
								{errorFor('restorePayment', 'label', item.id)}
							</p>{/if}
					</li>
				{/each}
			</ul>
		</details>
	{/if}
{/if}

<style>
	.back {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
	}
	.dim {
		color: var(--text-dim);
		margin: 0.25rem 0 0.75rem;
	}
	.card {
		list-style: none;
		margin: 0 0 0.75rem;
		padding: 0 0.8rem;
		border: 1px solid var(--border);
		border-radius: 10px;
		background: var(--bg);
	}
	.card > li {
		border-bottom: 1px solid var(--border);
	}
	.card > li:last-child {
		border-bottom: 0;
	}
	.item {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		min-height: 44px;
		color: var(--text);
		text-decoration: none;
	}
	.name {
		flex: none;
		max-width: 70%;
		overflow-wrap: anywhere;
	}
	.detail {
		flex: 1;
		min-width: 0;
		text-align: right;
		color: var(--text-dim);
	}
	.chev {
		color: var(--text-dim);
	}
	/* The faint italic add row that ends the list, like rc-addrow on a recipe. */
	.addrow {
		display: flex;
		align-items: center;
		min-height: 44px;
		color: var(--text-dim);
		font-style: italic;
		text-decoration: none;
	}
	.addrow:hover,
	.addrow:focus-visible {
		color: var(--accent);
	}
	.archived {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		min-height: 44px;
		padding: 0.25rem 0;
	}
	summary {
		display: flex;
		align-items: center;
		min-height: 44px;
		color: var(--text-dim);
		cursor: pointer;
	}
	.check {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		min-height: 44px;
	}
	.check input {
		margin: 0;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		margin-top: 0.75rem;
	}
	.secondary {
		background: var(--surface-alt);
		color: var(--text);
		border: 1px solid var(--border);
	}
</style>
