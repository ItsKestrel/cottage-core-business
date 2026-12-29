<script lang="ts">
	import { onMount } from 'svelte';
	import { transport } from '../../../../lib/impl/transport';
	import type { Draft } from '../draft';

	let { draft = $bindable() }: { draft: Draft } = $props();

	type Past = { name: string; phone: string; email: string; notes: string; lastOrderText: string };

	let found = $state<Past[]>([]);
	let open = $state(false);
	let active = $state(-1);
	let input = $state<HTMLInputElement>();
	onMount(() => {
		if (!draft.customerName) input?.focus();
	});

	const typed = $derived(draft.customerName.trim().replace(/\s+/g, ' '));
	const key = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
	/** "+ New customer" unless the typed name is a past customer already. */
	const offerNew = $derived(typed !== '' && !found.some((c) => key(c.name) === key(typed)));
	const count = $derived(found.length + (offerNew ? 1 : 0));

	let timer: ReturnType<typeof setTimeout> | undefined;
	let asked = 0;
	function search() {
		clearTimeout(timer);
		open = true;
		active = -1;
		const q = typed;
		timer = setTimeout(async () => {
			const n = ++asked;
			try {
				const r = await transport.request(`/orders/customers?q=${encodeURIComponent(q)}`);
				if (!r.ok) return;
				const body = (await r.json()) as { customers: Past[] };
				if (n === asked) found = q === '' ? [] : body.customers;
			} catch {
				// Offline or signed out: no suggestions, the typed name still works.
			}
		}, 150);
	}
	$effect(() => () => clearTimeout(timer));

	function pick(c: Past) {
		draft.customerName = c.name;
		draft.customerPhone = c.phone;
		draft.customerEmail = c.email;
		draft.customerNotes = c.notes;
		open = false;
	}
	function pickNew() {
		draft.customerName = typed;
		open = false;
	}
	function keydown(e: KeyboardEvent) {
		if (!open || count === 0) return;
		if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
			e.preventDefault();
			const d = e.key === 'ArrowDown' ? 1 : -1;
			active = (active + d + count) % count;
		} else if (e.key === 'Enter' && active >= 0) {
			e.preventDefault();
			if (active < found.length) pick(found[active]);
			else pickNew();
		} else if (e.key === 'Escape') {
			open = false;
		}
	}
</script>

<div class="customer">
	<div class="rel">
		<label for="customer-name" class="lbl">Customer name</label>
		<input
			id="customer-name"
			bind:this={input}
			bind:value={draft.customerName}
			role="combobox"
			aria-expanded={open && count > 0}
			aria-controls="customer-list"
			aria-autocomplete="list"
			aria-activedescendant={active >= 0 ? `customer-opt-${active}` : undefined}
			autocomplete="off"
			maxlength="60"
			oninput={search}
			onkeydown={keydown}
			onblur={() => setTimeout(() => (open = false), 150)}
		/>
		{#if open && count > 0}
			<ul class="drop" id="customer-list" role="listbox" aria-label="Customers">
				{#each found as c, i (c.name)}
					<li
						id="customer-opt-{i}"
						role="option"
						aria-selected={active === i}
						class:active={active === i}
						onmousedown={(e) => e.preventDefault()}
						onclick={() => pick(c)}
						onkeydown={() => {}}
					>
						<b>{c.name}</b>
						<span class="dim">
							{[c.phone || c.email, c.lastOrderText].filter(Boolean).join(' · ')}
						</span>
					</li>
				{/each}
				{#if offerNew}
					<li
						id="customer-opt-{found.length}"
						role="option"
						aria-selected={active === found.length}
						class:active={active === found.length}
						class="dim"
						onmousedown={(e) => e.preventDefault()}
						onclick={pickNew}
						onkeydown={() => {}}
					>
						+ New customer "{typed}"
					</li>
				{/if}
			</ul>
		{/if}
	</div>
	<div class="row">
		<label>
			<span class="lbl">Phone (optional)</span>
			<input
				type="tel"
				autocomplete="off"
				placeholder="Filled in for past customers"
				bind:value={draft.customerPhone}
			/>
		</label>
		<label>
			<span class="lbl">Email (optional)</span>
			<input type="email" autocomplete="off" bind:value={draft.customerEmail} />
		</label>
	</div>
	<label>
		<span class="lbl">About this customer (optional)</span>
		<input placeholder="e.g. nut allergy, prefers text" bind:value={draft.customerNotes} />
	</label>
</div>

<style>
	.customer {
		max-width: 30rem;
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
	}
	input {
		width: 100%;
		margin-top: 0;
	}
	label {
		margin-bottom: 0.5rem;
	}
	.rel {
		position: relative;
		margin-bottom: 0.75rem;
	}
	.row {
		display: flex;
		flex-wrap: wrap;
		gap: 0 0.75rem;
	}
	.row label {
		flex: 1 1 12rem;
		min-width: 0;
	}
	.drop {
		position: absolute;
		left: 0;
		right: 0;
		top: 100%;
		z-index: 5;
		list-style: none;
		margin: 2px 0 0;
		padding: 0;
		background: var(--bg);
		border: 1px solid var(--border);
		border-radius: 8px;
		box-shadow: 0 4px 12px rgb(0 0 0 / 0.12);
		overflow: hidden;
	}
	.drop li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0 0.5rem;
		min-height: 44px;
		padding: 0.3rem 0.75rem;
		border-bottom: 1px solid var(--border);
		cursor: pointer;
		box-sizing: border-box;
	}
	.drop li:last-child {
		border-bottom: 0;
	}
	.drop li:hover,
	.drop li.active {
		background: var(--accent-soft);
	}
</style>
