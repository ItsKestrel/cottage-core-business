<script lang="ts">
	import { displayBarcode } from '../../../../lib/barcodes';
	import { UNITS, type UnitId } from '../../../../lib/units';
	import { NEW, needsSize, type ItemKind, type Line, type PackageOption } from './lines';

	// The fields for one line, shown in the row's sheet. What a choice does (package and price
	// pre-fill, merging the same package) stays in LineEditor and comes in as callbacks.
	type Props = {
		line: Line;
		errors: Record<string, string>;
		items: { id: string; name: string; kind: ItemKind; units: { id: string; label: string }[] }[];
		packages: PackageOption[];
		products: { id: string; name: string }[];
		categories: { id: string; name: string }[];
		/** A looked-up name for the line's new barcode, or null. */
		suggestion: string | null;
		/** "$4.12/lb, up from $3.58", or null. */
		perUnit: string | null;
		onpickitem: (itemId: string) => void;
		onpickpackage: (packageId: string) => void;
		onpicknewkind: (kind: ItemKind) => void;
		onusesuggestion: () => void;
		onpricetyped: () => void;
		ondone: () => void;
		onremove: () => void;
	};

	let {
		line = $bindable(),
		errors,
		items,
		packages,
		products,
		categories,
		suggestion,
		perUnit,
		onpickitem,
		onpickpackage,
		onpicknewkind,
		onusesuggestion,
		onpricetyped,
		ondone,
		onremove
	}: Props = $props();

	const groups: { kind: ItemKind; label: string }[] = [
		{ kind: 'ingredient', label: 'Ingredients' },
		{ kind: 'packaging', label: 'Packaging' },
		{ kind: 'supply', label: 'Supplies' }
	];
	const kinds: { kind: ItemKind; label: string }[] = [
		{ kind: 'ingredient', label: 'Ingredient' },
		{ kind: 'packaging', label: 'Packaging' },
		{ kind: 'supply', label: 'Supply' }
	];
	const allUnits = (Object.keys(UNITS) as UnitId[]).map((u) => ({ id: u, label: UNITS[u].label }));
	const unitsFor = (itemId: string) =>
		itemId === NEW ? allUnits : (items.find((i) => i.id === itemId)?.units ?? allUnits);

	// The sheet sits inside the Add expense form, so Enter in a field would save the whole
	// expense. It means Done for this line instead.
	function enterIsDone(e: KeyboardEvent) {
		if (e.key !== 'Enter' || e.isComposing) return;
		if (!(e.target instanceof HTMLInputElement)) return;
		e.preventDefault();
		ondone();
	}
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="fields" onkeydown={enterIsDone}>
	{#if line.kind === 'stock'}
		{#if line.barcodes.length && line.itemId === ''}
			<p class="hint">
				New barcode {displayBarcode(line.barcodes[0])} - which item, and what size package?
			</p>
			{#if suggestion}
				<button type="button" class="suggest" onclick={onusesuggestion}>
					Use "{suggestion}" as a new item
				</button>
			{/if}
		{/if}
		{#if errors.barcode}<p role="alert" class="barcode-error">{errors.barcode}</p>{/if}
		<label>
			Item
			<select
				id="line-{line.key}-item"
				value={line.itemId}
				onchange={(e) => onpickitem(e.currentTarget.value)}
			>
				<option value="" disabled>Choose an item</option>
				{#each groups as g (g.kind)}
					{@const list = items.filter((it) => it.kind === g.kind)}
					{#if list.length}
						<optgroup label={g.label}>
							{#each list as it (it.id)}<option value={it.id}>{it.name}</option>{/each}
						</optgroup>
					{/if}
				{/each}
				<option value={NEW}>New item...</option>
			</select>
		</label>
		{#if line.itemId === NEW}
			<div class="pair">
				<label>
					New item name
					<input id="line-{line.key}-name" autocomplete="off" bind:value={line.newName} />
				</label>
				<label>
					Kind
					<select
						value={line.newKind}
						onchange={(e) => onpicknewkind(e.currentTarget.value as ItemKind)}
					>
						{#each kinds as k (k.kind)}<option value={k.kind}>{k.label}</option>{/each}
					</select>
				</label>
			</div>
		{/if}
		{#if errors.item}<p role="alert">{errors.item}</p>{/if}

		{#if line.itemId && line.itemId !== NEW}
			<label>
				Package
				<select
					id="line-{line.key}-package"
					value={line.packageId}
					onchange={(e) => onpickpackage(e.currentTarget.value)}
				>
					<option value="" disabled>Choose a size</option>
					{#each packages.filter((p) => p.itemId === line.itemId) as p (p.id)}<option value={p.id}>
							{p.label}
						</option>{/each}
					<option value={NEW}>New size...</option>
				</select>
			</label>
		{/if}
		{#if line.packageId === NEW || needsSize(line, packages)}
			{#if needsSize(line, packages)}<p><strong>Size needed</strong></p>{/if}
			<div class="pair">
				<label>
					Size
					<input
						id="line-{line.key}-size"
						inputmode="decimal"
						autocomplete="off"
						bind:value={line.newSize}
					/>
				</label>
				<label>
					Unit
					<select bind:value={line.newUnit}>
						{#each unitsFor(line.itemId) as u (u.id)}<option value={u.id}>{u.label}</option>{/each}
					</select>
				</label>
			</div>
		{/if}
		{#if errors.package}<p role="alert">{errors.package}</p>{/if}

		<div class="pair">
			<label>
				How many
				<input
					id="line-{line.key}-count"
					inputmode="decimal"
					autocomplete="off"
					bind:value={line.count}
				/>
				{#if errors.count}<span role="alert">{errors.count}</span>{/if}
			</label>
			<label>
				Price each
				<input
					id="line-{line.key}-price"
					inputmode="decimal"
					autocomplete="off"
					bind:value={line.price}
					oninput={onpricetyped}
				/>
				{#if errors.price}<span role="alert">{errors.price}</span>{/if}
			</label>
		</div>
		{#if perUnit}<p class="per-unit" class:up={perUnit.includes('up from')}>{perUnit}</p>{/if}
	{:else if line.kind === 'resale'}
		<label>
			Product
			<select id="line-{line.key}-product" bind:value={line.productId}>
				<option value="" disabled>Choose a product</option>
				{#each products as p (p.id)}<option value={p.id}>{p.name}</option>{/each}
			</select>
		</label>
		{#if errors.product}<p role="alert">{errors.product}</p>{/if}
		<div class="pair">
			<label>
				How many
				<input
					id="line-{line.key}-count"
					inputmode="numeric"
					autocomplete="off"
					bind:value={line.count}
				/>
				{#if errors.count}<span role="alert">{errors.count}</span>{/if}
			</label>
			<label>
				Price each
				<input
					id="line-{line.key}-price"
					inputmode="decimal"
					autocomplete="off"
					bind:value={line.price}
				/>
				{#if errors.price}<span role="alert">{errors.price}</span>{/if}
			</label>
		</div>
	{:else}
		<label>
			Description
			<input id="line-{line.key}-description" autocomplete="off" bind:value={line.description} />
		</label>
		{#if errors.description}<p role="alert">{errors.description}</p>{/if}
		<div class="pair">
			<label>
				Category
				<select id="line-{line.key}-category" bind:value={line.categoryId}>
					<option value="" disabled>Choose</option>
					{#each categories as c (c.id)}<option value={c.id}>{c.name}</option>{/each}
				</select>
				{#if errors.category}<span role="alert">{errors.category}</span>{/if}
			</label>
			<label>
				Amount
				<input
					id="line-{line.key}-amount"
					inputmode="decimal"
					autocomplete="off"
					bind:value={line.amount}
				/>
				{#if errors.amount}<span role="alert">{errors.amount}</span>{/if}
			</label>
		</div>
	{/if}

	<div class="acts">
		<button type="button" onclick={ondone}>Done</button>
		<button type="button" class="alt" onclick={onremove}>Remove</button>
	</div>
</div>

<style>
	.suggest {
		min-height: 44px;
		margin: 0 0 0.5rem;
	}
	.hint {
		margin: 0 0 0.5rem;
		font-weight: 600;
	}
	input,
	select {
		width: 100%;
		max-width: 100%;
	}
	.pair {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 0.5rem;
	}
	.pair > * {
		min-width: 0;
	}
	.per-unit {
		margin: 0 0 0.75rem;
		color: var(--text-dim);
	}
	.per-unit.up {
		color: var(--warn, var(--text));
		font-weight: 600;
	}
	.acts {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 0.5rem;
		margin-top: 0.5rem;
	}
	.acts button {
		min-height: 44px;
	}
	.alt {
		background: var(--accent-soft);
		color: var(--text);
	}
	[role='alert'] {
		margin: -0.5rem 0 0.75rem;
	}
	.barcode-error {
		margin: 0 0 0.5rem;
	}
	label [role='alert'] {
		display: block;
		margin: 0.25rem 0 0;
	}
</style>
