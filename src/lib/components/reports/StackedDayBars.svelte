<script lang="ts">
	import { gridValues, niceMax } from '../../chart-scale';

	type Bar = {
		key: string;
		label: string;
		href: string;
		costCents: number;
		profitCents: number;
		readout: string;
	};
	let {
		bars,
		directLabel,
		money,
		title,
		thinLabels = false
	}: {
		bars: Bar[];
		directLabel?: { key: string; text: string };
		money: (cents: number) => string;
		title: string;
		/** Month buckets: on a phone only every 5th label shows. */
		thinLabels?: boolean;
	} = $props();

	const W = 600;
	const H = 128;
	const PAD = 22;
	const BASE = H - 18;
	const TOP = 8;
	const GAP = 2;

	// A bar's height is its sales: cost plus any positive profit.
	const salesOf = (b: Bar) => b.costCents + Math.max(0, b.profitCents);
	const max = $derived(niceMax(Math.max(0, ...bars.map(salesOf))));
	const grid = $derived(gridValues(max));
	const slot = $derived((W - PAD) / Math.max(1, bars.length));
	const bw = $derived(Math.min(34, slot * 0.5));
	const scale = (cents: number) => (cents / max) * (BASE - TOP);

	function topRounded(x: number, y: number, w: number, h: number, r: number): string {
		r = Math.min(r, h, w / 2);
		return `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`;
	}

	let active = $state<string | null>(null);
</script>

<div class="chart">
	<div class="legend">
		<span><i class="sw profit"></i>Gross profit</span>
		<span><i class="sw cost"></i>Cost of goods sold</span>
	</div>
	<svg width="100%" viewBox="0 0 {W} {H}" role="img" aria-label={title} height={H}>
		{#each grid as g (g)}
			{@const y = BASE - scale(g)}
			<line x1={PAD} x2={W} y1={y} y2={y} class="grid" />
			<text x="0" y={y + 3} class="tick">{money(g)}</text>
		{/each}
		{#each bars as b, i (b.key)}
			{@const x = PAD + slot * i + (slot - bw) / 2}
			{@const hc = scale(b.costCents)}
			{@const hp = scale(Math.max(0, b.profitCents))}
			{@const topY = BASE - hc - (hp > 0 ? hp + (hc > 0 ? GAP : 0) : 0)}
			<a
				href={b.href}
				aria-label={b.readout}
				onmouseenter={() => (active = b.key)}
				onmouseleave={() => (active = null)}
				onfocus={() => (active = b.key)}
				onblur={() => (active = null)}
			>
				<rect x={PAD + slot * i} y="0" width={slot} height={H} fill="transparent" />
				{#if hc > 0}
					{#if hp > 0}
						<rect {x} y={BASE - hc} width={bw} height={hc} class="cost" />
					{:else}
						<path d={topRounded(x, BASE - hc, bw, hc, 4)} class="cost" />
					{/if}
				{/if}
				{#if hp > 0}
					<path d={topRounded(x, BASE - hc - hp - (hc > 0 ? GAP : 0), bw, hp, 4)} class="profit" />
				{/if}
				<text
					x={x + bw / 2}
					y={H - 4}
					text-anchor="middle"
					class="xlabel"
					class:thin={thinLabels && i % 5 !== 0}
				>
					{b.label}
				</text>
				{#if directLabel && directLabel.key === b.key}
					<text x={x + bw / 2} y={topY - 6} text-anchor="middle" class="direct">
						{directLabel.text}
					</text>
				{/if}
			</a>
		{/each}
		{#each bars as b, i (b.key)}
			{#if active === b.key}
				{@const x = PAD + slot * i + (slot - bw) / 2}
				{@const topY =
					BASE -
					scale(b.costCents + Math.max(0, b.profitCents)) -
					(b.profitCents > 0 && b.costCents > 0 ? GAP : 0)}
				{@const tw = Math.min(W, b.readout.length * 5.6 + 12)}
				{@const tx = Math.min(W - tw, Math.max(PAD, x + bw / 2 - tw / 2))}
				{@const ty = Math.max(0, topY - 32)}
				<g class="tip" pointer-events="none">
					<rect x={tx} y={ty} width={tw} height="18" rx="4" />
					<text x={tx + tw / 2} y={ty + 12.5} text-anchor="middle">{b.readout}</text>
				</g>
			{/if}
		{/each}
	</svg>
	<table class="sr-only">
		<caption>{title}</caption>
		<thead>
			<tr><th>Day</th><th>Gross profit</th><th>Cost of goods sold</th><th>Summary</th></tr>
		</thead>
		<tbody>
			{#each bars as b (b.key)}
				<tr>
					<th scope="row">{b.label}</th>
					<td>{money(b.profitCents)}</td>
					<td>{money(b.costCents)}</td>
					<td>{b.readout}</td>
				</tr>
			{/each}
		</tbody>
	</table>
</div>

<style>
	.chart {
		min-width: 0;
	}
	.legend {
		display: flex;
		gap: 12px;
		font-size: 10.5px;
		color: var(--text-dim);
		flex-wrap: wrap;
		margin-bottom: 4px;
	}
	.sw {
		display: inline-block;
		width: 10px;
		height: 10px;
		border-radius: 3px;
		vertical-align: -1px;
		margin-right: 4px;
	}
	.sw.profit,
	path.profit {
		background: var(--chart-profit);
		fill: var(--chart-profit);
	}
	.sw.cost,
	rect.cost,
	path.cost {
		background: var(--chart-cost);
		fill: var(--chart-cost);
	}
	svg {
		display: block;
		overflow: visible;
	}
	svg text {
		font-family: system-ui, sans-serif;
	}
	.grid {
		stroke: var(--border);
	}
	.tick {
		font-size: 9px;
		fill: var(--text-dim);
	}
	.xlabel {
		font-size: 10px;
		fill: var(--text-dim);
	}
	.direct {
		font-size: 10px;
		font-weight: 700;
		fill: var(--text);
	}
	a:focus-visible rect[fill='transparent'] {
		stroke: var(--accent);
		stroke-width: 2;
	}
	a {
		outline: none;
	}
	.tip rect {
		fill: var(--text);
	}
	.tip text {
		font-size: 10px;
		fill: var(--bg);
	}
	/* Month buckets: on a phone only every 5th day is labelled. */
	@media (max-width: 600px) {
		.xlabel.thin {
			display: none;
		}
	}
	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		margin: -1px;
		padding: 0;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
		border: 0;
	}
</style>
