<script lang="ts">
	type Row = {
		label: string;
		cents: number;
		href: string;
		amountText: string;
		/** A small change label after the amount, e.g. "▲18%". */
		note?: { text: string; trend: 'up' | 'down' | 'same' | 'new' };
	};
	let { rows }: { rows: Row[] } = $props();

	const hasNotes = $derived(rows.some((r) => r.note));

	const max = $derived(Math.max(1, ...rows.map((r) => r.cents)));
</script>

<div class="cats">
	{#each rows as r (`${r.href}|${r.label}`)}
		<a class="cat" class:noted={hasNotes} href={r.href}>
			<span class="name">{r.label}</span>
			<span class="track">
				<span class="bar" style:width="{Math.max(0, (r.cents / max) * 100)}%"></span>
			</span>
			<span class="amt">{r.amountText}</span>
			{#if hasNotes}
				<span class="note {r.note?.trend}">{r.note?.text}</span>
			{/if}
		</a>
	{/each}
</div>

<style>
	.cat {
		display: grid;
		/* The mockup's compact rows: name, a 10px bar, amount. */
		grid-template-columns: 6rem 1fr auto;
		gap: 6px;
		align-items: center;
		padding: 3px 0;
		font-size: 0.85rem;
		color: var(--text);
		text-decoration: none;
	}
	/* A tappable row on a phone is at least 44px tall. */
	@media (max-width: 640px) {
		.cat {
			min-height: 44px;
		}
	}
	.cat.noted {
		grid-template-columns: 6rem 1fr auto 3.2rem;
	}
	.note {
		font-size: 0.75rem;
		text-align: right;
		white-space: nowrap;
		color: var(--text-dim);
	}
	.note.up {
		color: var(--warn);
	}
	.note.down {
		color: var(--badge-3);
	}
	.name {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.track {
		display: block;
		min-width: 0;
	}
	.bar {
		display: block;
		height: 10px;
		border-radius: 0 4px 4px 0;
		background: var(--chart-bar);
	}
	.amt {
		text-align: right;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}
</style>
