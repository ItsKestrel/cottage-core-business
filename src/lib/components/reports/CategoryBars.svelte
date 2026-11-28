<script lang="ts">
	let { rows }: { rows: { label: string; cents: number; href: string; amountText: string }[] } =
		$props();

	const max = $derived(Math.max(1, ...rows.map((r) => r.cents)));
</script>

<div class="cats">
	{#each rows as r (r.label)}
		<a class="cat" href={r.href}>
			<span class="name">{r.label}</span>
			<span class="track">
				<span class="bar" style:width="{Math.max(0, (r.cents / max) * 100)}%"></span>
			</span>
			<span class="amt">{r.amountText}</span>
		</a>
	{/each}
</div>

<style>
	.cat {
		display: grid;
		grid-template-columns: 72px 1fr 44px;
		gap: 6px;
		align-items: center;
		padding: 2px 0;
		font-size: 11.5px;
		min-height: 44px;
		color: var(--text);
		text-decoration: none;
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
