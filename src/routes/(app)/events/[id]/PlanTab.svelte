<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { enhance } from '../../../../lib/backend/enhance';
	import type { SubmitFunction } from '$app/forms';
	import { page } from '$app/state';
	import type { Snippet } from 'svelte';
	import type { EventPlan, PlanRow } from '../../../../lib/core/events/plan';

	type Addable = { id: string; name: string; soldLast: number | null };
	type Row = PlanRow & { placeholder: boolean };
	/** A row kept on screen at 0 until reload: saved to 0, or picked with nothing to bring yet. */
	type Kept = { row: Row; after: string | null };

	let {
		plan,
		addable,
		error = null,
		children
	}: {
		plan: EventPlan;
		addable: Addable[];
		error?: { message: string; product: string } | null;
		/** Shown under the menu: the Supplies card. */
		children?: Snippet;
	} = $props();

	const PHONE_ROWS = 5;
	// An action URL that keeps the page's own params (?tab=plan, back), so saving stays on Plan.
	const ownParams = $derived(
		[...page.url.searchParams]
			.filter(([k]) => !k.startsWith('/'))
			.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
	);
	const act = (name: string) => `?${[...ownParams, `/${name}`].join('&')}`;
	let hydrated = $state(false);
	onMount(() => (hydrated = true));

	let kept = $state<Kept[]>([]);
	// What a row shows while its save is in flight, so the server's earlier answers don't undo
	// clicks and typing that came after.
	let pending = $state<Record<string, number>>({});
	let expanded = $state(false);
	let picking = $state(false);
	let filter = $state('');
	let filterInput = $state<HTMLInputElement>();

	const rows = $derived.by(() => {
		const list: Row[] = plan.rows.map((r) => ({ ...r, placeholder: false }));
		const ids = new Set(list.map((r) => r.productId));
		for (const k of kept) {
			if (ids.has(k.row.productId)) continue;
			const at = k.after === null ? 0 : list.findIndex((r) => r.productId === k.after) + 1;
			list.splice(at > 0 || k.after === null ? at : list.length, 0, k.row);
			ids.add(k.row.productId);
		}
		return list;
	});
	const shownIds = $derived(new Set(rows.map((r) => r.productId)));
	const choices = $derived(
		addable
			.filter((p) => !shownIds.has(p.id))
			.filter((p) => p.name.toLowerCase().includes(filter.trim().toLowerCase()))
	);
	const errorName = $derived(
		error ? (rows.find((r) => r.productId === error.product)?.name ?? null) : null
	);

	const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
	const menuTitle = $derived(
		plan.productCount
			? `Menu · ${plural(plan.productCount, 'product', 'products')} · ${plural(plan.itemCount, 'item', 'items')}`
			: 'Menu'
	);
	const makeTitle = $derived(
		[
			'To make',
			plan.toMake.length ? plural(plan.toMake.length, 'product', 'products') : null,
			plan.suppliesToMake.length ? plural(plan.suppliesToMake.length, 'supply', 'supplies') : null
		]
			.filter(Boolean)
			.join(' · ')
	);
	const qtyOf = (r: Row) => pending[r.productId] ?? r.bring;
	const whole = (raw: FormDataEntryValue | string | null) => {
		const t = String(raw ?? '').trim();
		return /^\d+$/.test(t) && Number(t) <= 9999 ? Number(t) : null;
	};

	function keep(row: Row) {
		const i = rows.findIndex((r) => r.productId === row.productId);
		const after = i > 0 ? rows[i - 1].productId : i === 0 ? null : (rows.at(-1)?.productId ?? null);
		kept = [...kept.filter((k) => k.row.productId !== row.productId), { row, after }];
	}

	function placeholder(p: Addable): Row {
		return {
			productId: p.id,
			name: p.name,
			bring: 0,
			freshFree: 0,
			frozenFree: 0,
			packagedFree: 0,
			madeFree: null,
			soldLast: p.soldLast,
			short: 0,
			heldText: null,
			archived: false,
			forSale: true,
			placeholder: true
		};
	}

	// One save in flight per row, latest wins: taps made while a save is out only move `pending`,
	// and when the save comes back the form posts again if the newest amount differs from what
	// was sent. The server applies amounts in the order they were made.
	const inflight: Record<string, boolean> = {};
	const queued: Record<string, boolean> = {};
	const resending: Record<string, boolean> = {};
	const sent: Record<string, number | null> = {};

	/** Posts a Bring amount; the server stays the source of truth. */
	function send(id: string, q: number | null) {
		if (q !== null) pending[id] = q;
		inflight[id] = true;
		sent[id] = q;
		return async ({ update }: { update: (o?: { reset?: boolean }) => Promise<void> }) => {
			try {
				await update({ reset: false });
			} finally {
				inflight[id] = false;
				const form = queued[id]
					? (document.getElementById(`bring-${id}`) as HTMLInputElement | null)?.form
					: null;
				queued[id] = false;
				if (form) {
					resending[id] = true;
					form.requestSubmit();
				} else delete pending[id];
			}
		};
	}

	// enhance keeps the first submit function it is given, so this looks the row up by id.
	const save =
		(id: string): SubmitFunction =>
		({ formData, cancel }) => {
			const q = whole(formData.get('qty'));
			const r = rows.find((x) => x.productId === id);
			if (q === 0 && r) keep({ ...r, bring: 0, short: 0 });
			if (inflight[id]) {
				if (q !== null) pending[id] = q;
				queued[id] = true;
				return cancel();
			}
			const again = resending[id];
			resending[id] = false;
			// The newest amount is what was just saved (Enter then blur, or + then −): done.
			if (again && q === sent[id]) {
				delete pending[id];
				return cancel();
			}
			return send(id, q);
		};

	const pick =
		(p: Addable): SubmitFunction =>
		({ cancel }) => {
			picking = false;
			filter = '';
			const row = placeholder(p);
			keep(row);
			void tick().then(() => document.getElementById(`bring-${p.id}`)?.focus());
			// Nothing to bring yet: the row is only on screen until an amount above 0 is saved.
			if (!p.soldLast) return cancel();
			return send(p.id, p.soldLast);
		};

	function step(e: MouseEvent, r: Row, by: number) {
		const form = (e.currentTarget as HTMLButtonElement).form!;
		const input = form.elements.namedItem('qty') as HTMLInputElement;
		const now = whole(input.value) ?? qtyOf(r);
		const next = Math.min(9999, Math.max(0, now + by));
		if (next === now) return;
		input.value = String(next);
		form.requestSubmit();
	}

	async function opened(e: Event) {
		if (!(e.currentTarget as HTMLDetailsElement).open) return;
		await tick();
		filterInput?.focus();
	}

	function packagedText(r: Row) {
		if (r.placeholder) return '—';
		return r.frozenFree > 0 ? `${r.freshFree} + ${r.frozenFree} frozen` : String(r.freshFree);
	}

	function subLine(r: Row) {
		return [
			r.placeholder ? null : `free ${r.packagedFree}`,
			r.heldText,
			r.soldLast !== null ? `sold ${r.soldLast}` : null
		]
			.filter(Boolean)
			.join(' · ');
	}
</script>

<div class="plan" data-hydrated={hydrated ? 'true' : undefined}>
	<section class="card" aria-labelledby="menu-h">
		<div class="head">
			<h2 id="menu-h">{menuTitle}</h2>
			{#if plan.canCopy}
				<form method="post" action={act('copyLast')} use:enhance>
					<button type="submit" class="linkbtn">Copy last time's amounts</button>
				</form>
			{/if}
		</div>

		{#if error}
			<p role="alert" class="err">
				{#if errorName}{errorName}:
				{/if}{error.message}
			</p>
		{/if}

		<div class="scroll">
			<table class="menu">
				<thead>
					<tr>
						<th>Product</th>
						<th class="n">Bring</th>
						<th class="n">Packaged, free</th>
						<th class="n">Made, not packaged</th>
						<th class="n">Sold last time</th>
						<th class="n">Short</th>
					</tr>
				</thead>
				<tbody>
					{#each rows as r, i (r.productId)}
						<tr class:extra={hydrated && i >= PHONE_ROWS && !expanded}>
							<td class="name">
								<span class="nm">{r.name}</span>
								{#if r.archived || !r.forSale}<span class="dim">(not for sale)</span>{/if}
								{#if r.heldText}<span class="held dim">{r.heldText}</span>{/if}
								<span class="sub dim">{subLine(r)}</span>
							</td>
							<td class="bring">
								<form
									method="post"
									action={act('setQty')}
									class="stepper"
									use:enhance={save(r.productId)}
								>
									<input type="hidden" name="product" value={r.productId} />
									<button
										type="button"
										class="btn alt"
										aria-label="One fewer {r.name}"
										disabled={!hydrated || qtyOf(r) <= 0}
										onclick={(e) => step(e, r, -1)}
									>
										−
									</button>
									<input
										id="bring-{r.productId}"
										name="qty"
										inputmode="numeric"
										autocomplete="off"
										aria-label="Bring {r.name}"
										value={qtyOf(r)}
										onchange={(e) => e.currentTarget.form?.requestSubmit()}
									/>
									<button
										type="button"
										class="btn alt"
										aria-label="One more {r.name}"
										disabled={!hydrated || qtyOf(r) >= 9999}
										onclick={(e) => step(e, r, 1)}
									>
										+
									</button>
									{#if !hydrated}<button type="submit" class="btn alt">Save</button>{/if}
								</form>
							</td>
							<td class="n">{packagedText(r)}</td>
							<td class="n">
								{r.madeFree !== null && r.madeFree > 0 ? `about ${r.madeFree}` : '—'}
							</td>
							<td class="n">{r.soldLast ?? '—'}</td>
							<td class="n">
								{#if r.placeholder}—{:else if r.short > 0}<span class="short">
										{r.short}
									</span>{:else}<span class="ok">✓</span>{/if}
							</td>
						</tr>
					{/each}
					{#if hydrated && rows.length > PHONE_ROWS && !expanded}
						<tr class="more">
							<td colspan="6">
								<button type="button" class="linkbtn" onclick={() => (expanded = true)}>
									{rows.length - PHONE_ROWS} more…
								</button>
							</td>
						</tr>
					{/if}
					<tr class="add">
						<td colspan="6">
							<details bind:open={picking} ontoggle={opened}>
								<summary class="addrow">+ add product</summary>
								<div class="picker">
									<input
										bind:this={filterInput}
										bind:value={filter}
										aria-label="Find a product"
										placeholder="Find a product"
										autocomplete="off"
									/>
									<ul>
										{#each choices as p (p.id)}
											<li>
												<form method="post" action={act('setQty')} use:enhance={pick(p)}>
													<input type="hidden" name="product" value={p.id} />
													<!-- Without JavaScript a product that sold nothing is added at 1; with it, pick() adds a 0 row on screen and posts nothing. -->
													<input type="hidden" name="qty" value={p.soldLast || 1} />
													<button type="submit" class="opt" aria-label="Add {p.name}">
														<span>{p.name}</span>
														{#if p.soldLast !== null}
															<span class="dim">sold {p.soldLast} last time</span>
														{/if}
													</button>
												</form>
											</li>
										{:else}
											<li class="dim none">
												{addable.length ? 'No product matches' : 'Every product is on the menu'}
											</li>
										{/each}
									</ul>
								</div>
							</details>
						</td>
					</tr>
				</tbody>
			</table>
		</div>
	</section>

	{@render children?.()}

	{#if plan.productCount || plan.suppliesToMake.length}
		<section class="card" aria-labelledby="make-h">
			<h2 id="make-h">{makeTitle}</h2>
			{#each plan.toMake as m (m.productId)}
				<div class="make">
					<span class="what"><b>{m.name}</b> <span class="dim">· {m.text}</span></span>
					<span class="acts">
						{#if m.pack}<a class="btn alt" href={m.pack.href}>Package {m.pack.packs}</a>{/if}
						{#if m.make}
							<a class="btn" href={m.make.href}>
								Make {plural(m.make.batches, 'batch', 'batches')}
							</a>
						{/if}
					</span>
				</div>
			{:else}
				{#if plan.productCount}<p class="ok">Everything on the menu is ready</p>{/if}
			{/each}
			{#each plan.suppliesToMake as m (m.itemId)}
				<div class="make">
					<span class="what"><b>{m.name}</b> <span class="dim">· {m.text}</span></span>
					<span class="acts">
						{#if m.make}
							<a class="btn" href={m.make.href}>
								Make {plural(m.make.batches, 'batch', 'batches')}
							</a>
						{/if}
					</span>
				</div>
			{/each}
			{#if plan.anyFrozenCounted}
				<p class="dim note">Frozen stock counts toward what you bring. Thaw it the night before.</p>
			{/if}
		</section>
	{/if}
</div>

<style>
	.plan {
		display: grid;
		gap: 0.75rem;
	}
	.card {
		min-width: 0;
		border: 1px solid var(--border);
		border-radius: 10px;
		padding: 0.6rem 0.8rem;
		background: var(--bg);
	}
	.head {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 0 0.75rem;
	}
	.head form {
		margin: 0 0 0 auto;
	}
	h2 {
		margin: 0;
		min-height: 44px;
		display: flex;
		align-items: center;
		font-size: 1rem;
	}
	.linkbtn {
		min-height: 44px;
		padding: 0 0.25rem;
		background: transparent;
		color: var(--accent);
		font-weight: 400;
		text-decoration: underline;
	}
	.err {
		margin: 0.25rem 0;
		color: var(--danger);
	}
	.scroll {
		overflow-x: auto;
	}
	table {
		width: 100%;
		border-collapse: collapse;
		font-variant-numeric: tabular-nums;
	}
	th {
		padding: 0.3rem 0.4rem;
		font-size: 0.8rem;
		font-weight: 600;
		color: var(--text-dim);
		text-align: left;
		border-bottom: 1px solid var(--border);
	}
	td {
		padding: 0.25rem 0.4rem;
		border-bottom: 1px solid var(--border);
		vertical-align: middle;
	}
	.n {
		text-align: right;
		white-space: nowrap;
	}
	th.n:nth-child(2),
	td.bring {
		text-align: center;
	}
	.name {
		overflow-wrap: anywhere;
	}
	.held {
		display: block;
	}
	.sub {
		display: none;
	}
	.stepper {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		margin: 0;
	}
	.stepper .btn {
		min-width: 44px;
		padding: 0 0.6rem;
		font-size: 1.1rem;
	}
	.stepper input[name='qty'] {
		width: 4rem;
		text-align: center;
	}
	.short {
		color: var(--warn);
		font-weight: 700;
	}
	.ok {
		color: var(--badge-3);
	}
	p.ok {
		margin: 0.25rem 0;
		font-weight: 700;
	}
	tr.more {
		display: none;
	}
	tr.more td,
	tr.add td {
		padding: 0;
		border-bottom: 0;
	}
	/* The faint italic add row that ends the list, like rc-addrow on a recipe. */
	.addrow {
		display: flex;
		align-items: center;
		min-height: 44px;
		padding: 5px 6px;
		color: var(--text-dim);
		font-style: italic;
		cursor: pointer;
		list-style: none;
	}
	.addrow::-webkit-details-marker {
		display: none;
	}
	.addrow:hover,
	.addrow:focus-visible {
		color: var(--accent);
	}
	.picker {
		padding: 0 6px 0.5rem;
	}
	.picker input {
		width: 100%;
		max-width: 24rem;
	}
	.picker ul {
		list-style: none;
		margin: 0.25rem 0 0;
		padding: 0;
		max-height: 16rem;
		overflow-y: auto;
	}
	.picker form {
		margin: 0;
	}
	.opt {
		display: flex;
		justify-content: space-between;
		gap: 0.5rem;
		width: 100%;
		max-width: 24rem;
		padding: 0.4rem 0.6rem;
		background: transparent;
		color: var(--text);
		font-weight: 400;
		text-align: left;
	}
	.opt:hover,
	.opt:focus-visible {
		background: var(--surface-alt);
	}
	.none {
		padding: 0.5rem 0.6rem;
	}
	.make {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 0.4rem 0.75rem;
		padding: 0.35rem 0;
		border-bottom: 1px solid var(--border);
	}
	.what {
		flex: 1 1 14rem;
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.acts {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		margin-left: auto;
	}
	.note {
		margin: 0.5rem 0 0;
	}
	@media (max-width: 639.98px) {
		.scroll {
			overflow-x: visible;
		}
		table,
		tbody,
		tr,
		td {
			display: block;
		}
		thead {
			display: none;
		}
		tbody tr:not(.more):not(.add) {
			display: grid;
			grid-template-columns: minmax(0, 1fr) auto;
			align-items: center;
			gap: 0.5rem;
			border-bottom: 1px solid var(--border);
		}
		tbody tr.extra:not(.more):not(.add) {
			display: none;
		}
		tbody tr.more {
			display: block;
		}
		td {
			padding: 0.3rem 0;
			border-bottom: 0;
		}
		td.n {
			display: none;
		}
		.held {
			display: none;
		}
		.sub {
			display: block;
			font-size: 0.8rem;
		}
		.nm {
			font-weight: 700;
		}
		.stepper input[name='qty'] {
			width: 3.25rem;
		}
	}
</style>
