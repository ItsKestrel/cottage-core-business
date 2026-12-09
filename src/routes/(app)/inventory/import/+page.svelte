<script lang="ts">
	import { enhance } from '../../../../lib/backend/enhance';
	import type { ActionDataOf } from '../../../../lib/backend/types';
	import type { PageProps } from './$types';

	type Form = NonNullable<ActionDataOf<typeof import('./page.backend').actions>>;
	type Key<T> = T extends unknown ? keyof T : never;
	/** Every result's fields, the ones a result lacks being undefined, so any can be read. */
	type Loose<T> = T extends unknown
		? T & { [K in Exclude<Key<Form>, keyof T>]?: undefined }
		: never;

	let {
		form: result
	}: PageProps & {
		form: ActionDataOf<typeof import('./page.backend').actions>;
	} = $props();
	const form = $derived(result as Loose<Form> | undefined);

	const preview = $derived(form?.lines ? form : null);
	const fieldError = $derived(form?.fields?.file);
	const label = { new: 'New', update: 'Update', error: 'Error' } as const;
</script>

<svelte:head><title>Import cost list</title></svelte:head>

<h1>Import cost list</h1>

{#if preview?.totals && !preview.headerError}
	<p>
		<strong>{preview.totals.new}</strong> new, <strong>{preview.totals.update}</strong> updated,
		<strong>{preview.totals.error}</strong> with errors (skipped). Nothing is saved until you confirm.
	</p>
	<div class="scroll">
		<table>
			<thead>
				<tr>
					<th>Row</th><th>Status</th><th>Name</th><th>Package</th><th>Cost</th><th>On hand</th><th>
						Minimum
					</th>
				</tr>
			</thead>
			<tbody>
				{#each preview.lines as l (l.row)}
					<tr>
						<td>{l.row}</td>
						<td>
							<span class="badge {l.status}">{label[l.status]}</span>
							{#each l.errors as e (e)}<div class="err">{e}</div>{/each}
							{#if l.archivedItemId}
								<a class="textlink" href="/inventory/{l.archivedItemId}">Open archived item</a>
							{/if}
						</td>
						<td>{l.name}</td>
						<td>{l.packageText}</td>
						<td>{l.costText}</td>
						<td>{l.onHandText}</td>
						<td>{l.minimumText}</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
	<form method="post" action="?/confirm" use:enhance>
		<input type="hidden" name="csv" value={preview.csv} />
		<button type="submit" disabled={preview.totals.new + preview.totals.update === 0}>
			Import {preview.totals.new + preview.totals.update} items
		</button>
		<a class="textlink" href="/inventory/import">Start over</a>
	</form>
{:else}
	{#if form?.message}<p role="alert">{form.message}</p>{/if}
	{#if preview?.headerError}<p role="alert">{preview.headerError}</p>{/if}
	<section>
		<p>
			Use a CSV exported from Excel or Google Sheets. Required columns: <code>name</code>,
			<code>package size</code>, <code>unit</code>, <code>cost</code>. Optional:
			<code>category</code>, <code>kind</code>, <code>on hand</code>, <code>minimum</code>.
		</p>
		<pre>name,package size,unit,cost
"Flour, all-purpose",5,lb,4.99</pre>
	</section>
	<form method="post" action="?/preview" enctype="multipart/form-data" use:enhance>
		<label>
			CSV file
			<input type="file" name="file" accept=".csv,text/csv" />
		</label>
		<label>
			Or paste it here
			<textarea name="csv" rows="8"></textarea>
		</label>
		{#if fieldError}<p role="alert">{fieldError}</p>{/if}
		<button type="submit">Preview</button>
		<a class="textlink" href="/inventory">Cancel</a>
	</form>
{/if}

<style>
	.scroll {
		overflow-x: auto;
	}
	table {
		border-collapse: collapse;
		width: 100%;
	}
	th,
	td {
		text-align: left;
		padding: 0.4rem 0.6rem;
		border-bottom: 1px solid var(--border);
		vertical-align: top;
	}
	.badge {
		font-size: 0.8rem;
		font-weight: 700;
		padding: 0.1rem 0.5rem;
		border-radius: 999px;
		border: 1px solid var(--border);
	}
	.badge.error,
	.err {
		color: var(--warn);
	}
	pre {
		overflow-x: auto;
	}
	button {
		min-height: 44px;
	}
</style>
