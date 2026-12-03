<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import BarcodeScanner from '../../../../lib/components/BarcodeScanner.svelte';
	import type { ActionData, PageData } from './$types';

	let {
		data,
		form,
		onsheet
	}: {
		data: PageData;
		form: ActionData;
		/** Opens the Add package sheet in place; without JavaScript the link goes to `?sheet=package`. */
		onsheet: (e: MouseEvent, which: 'package') => void;
	} = $props();

	const errs = (action: string) =>
		(form && 'action' in form && form.action === action && 'fields' in form
			? (form.fields as Record<string, string>)
			: {}) as Record<string, string>;
	/** Errors from a package's own form show under that package only. */
	const forPackage = (action: string, packageId: string) =>
		form && 'values' in form && (form.values as Record<string, string>).packageId === packageId
			? errs(action)
			: ({} as Record<string, string>);

	// Barcode errors go away once that form is edited again (so a stale "already on ..." never
	// sits beside a new message).
	let dismissed = $state.raw<unknown>(null);
	const barcodeErr = (packageId: string) =>
		form === dismissed ? {} : forPackage('addBarcode', packageId);
	const barcodeForms: Record<string, HTMLFormElement> = {};
	const barcodeScanners: Record<string, ReturnType<typeof BarcodeScanner>> = {};

	/** The form whose post is in flight; its buttons are disabled so a double tap posts once. */
	let pending = $state<string | null>(null);
	const track =
		(name: string, done?: () => void, reset = false): SubmitFunction =>
		() => {
			pending = name;
			return async ({ update }) => {
				try {
					await update({ reset });
					done?.();
				} finally {
					pending = null;
				}
			};
		};
</script>

{#if data.packages.length === 0}
	<p class="dim">No packages yet.</p>
{:else}
	<ul class="packages">
		{#each data.packages as p (p.id)}
			<li class="card" class:needs={p.needsSize}>
				<div class="top">
					<h2>
						{p.label}
						{#if p.needsSize}
							<span class="pill">Size needed</span>
						{:else}
							<span class="size">({p.sizeText})</span>
						{/if}
					</h2>
					<details class="more">
						<summary aria-label="More for {p.label}">⋯</summary>
						<div class="menu">
							<form
								method="post"
								action="?tab=packages&/archivePackage"
								use:enhance={track(`archive-${p.id}`)}
							>
								<input type="hidden" name="id" value={p.id} />
								<button type="submit" class="alt" disabled={pending !== null}>Archive</button>
							</form>
						</div>
					</details>
				</div>

				{#if p.needsSize}
					<form
						method="post"
						action="?tab=packages&/packageSize"
						use:enhance={track(`size-${p.id}`)}
						class="size-form"
					>
						<input type="hidden" name="packageId" value={p.id} />
						<label>
							Size ({data.item.unitLabel})
							<input name="size" inputmode="decimal" autocomplete="off" required />
						</label>
						{#if forPackage('packageSize', p.id).size}
							<p role="alert">{forPackage('packageSize', p.id).size}</p>
						{/if}
						<button type="submit" disabled={pending !== null}>Save size</button>
					</form>
				{/if}

				{#if p.barcodes.length}
					<ul class="barcodes">
						{#each p.barcodes as b (b.code)}
							<li>
								<span>Barcode {b.text}</span>
								<form
									method="post"
									action="?tab=packages&/removeBarcode"
									use:enhance={track(`remove-${p.id}-${b.code}`)}
								>
									<input type="hidden" name="packageId" value={p.id} />
									<input type="hidden" name="code" value={b.code} />
									<button type="submit" class="alt" disabled={pending !== null}>Remove</button>
								</form>
							</li>
						{/each}
					</ul>
				{/if}

				<form
					method="post"
					action="?tab=packages&/addBarcode"
					use:enhance={track(
						`barcode-${p.id}`,
						// The answer (added, or an alert) replaces "Adding barcode...".
						() => barcodeScanners[p.id]?.clearStatus(),
						// An added code clears the field for the next one.
						true
					)}
					bind:this={barcodeForms[p.id]}
					oninput={() => (dismissed = form)}
				>
					<input type="hidden" name="packageId" value={p.id} />
					<BarcodeScanner
						bind:this={barcodeScanners[p.id]}
						id="barcode-{p.id}"
						name="barcode"
						label="Add barcode to {p.label}"
						onscan={() => {
							barcodeForms[p.id]?.requestSubmit();
							return { message: 'Adding barcode...' };
						}}
					/>
					{#if barcodeErr(p.id).barcode}<p role="alert">{barcodeErr(p.id).barcode}</p>{/if}
					{#if barcodeErr(p.id).id}<p role="alert">{barcodeErr(p.id).id}</p>{/if}
					<button type="submit" class="alt" disabled={pending !== null}>Add</button>
				</form>
			</li>
		{/each}
	</ul>
{/if}

<p>
	<a class="button" href="?tab=packages&sheet=package" onclick={(e) => onsheet(e, 'package')}>
		+ Add package
	</a>
</p>

<style>
	.packages {
		display: grid;
		gap: 0.6rem;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.card {
		border: 1px solid var(--border);
		border-radius: 10px;
		padding: 0.6rem 0.75rem;
		background: var(--bg);
		min-width: 0;
	}
	.card.needs {
		border-color: var(--warn);
	}
	.top {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 0.5rem;
		margin-bottom: 0.4rem;
	}
	.top h2 {
		min-width: 0;
		margin: 0;
		font-size: 0.95rem;
		overflow-wrap: anywhere;
	}
	.size {
		color: var(--text-dim);
		font-weight: 400;
	}
	.pill {
		margin-left: 0.25rem;
		font-size: 0.75rem;
		font-weight: 700;
		padding: 0.1rem 0.5rem;
		border-radius: 999px;
		border: 1px solid var(--warn);
		color: var(--warn);
		white-space: nowrap;
	}
	.more {
		position: relative;
		flex: none;
	}
	.more summary {
		display: flex;
		align-items: center;
		justify-content: center;
		min-width: 44px;
		min-height: 44px;
		list-style: none;
		cursor: pointer;
		font-size: 1.2rem;
	}
	.more summary::-webkit-details-marker {
		display: none;
	}
	.menu {
		position: absolute;
		right: 0;
		z-index: 10;
		padding: 0.4rem;
		border: 1px solid var(--border);
		border-radius: 8px;
		background: var(--bg);
		box-shadow: 0 4px 14px rgb(0 0 0 / 0.12);
	}
	.barcodes {
		margin: 0 0 0.5rem;
		padding: 0;
		list-style: none;
	}
	.barcodes li {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 0.5rem;
		min-height: 44px;
		border-bottom: 1px solid var(--border);
	}
	.barcodes li > span {
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.alt {
		background: var(--surface-alt);
		color: var(--text);
		border: 1px solid var(--border);
	}
	.button {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		padding: 0 1rem;
		border: 1px solid var(--border);
		border-radius: 6px;
		background: var(--surface-alt);
		color: var(--text);
		font-weight: 600;
		text-decoration: none;
	}
	.dim {
		color: var(--text-dim);
	}
</style>
