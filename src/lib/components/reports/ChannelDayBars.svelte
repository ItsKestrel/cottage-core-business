<script lang="ts">
	import { gridValues, niceMax } from '../../chart-scale';

	type Bar = {
		key: string;
		label: string;
		href: string;
		boothCents: number;
		ordersCents: number;
		readout: string;
	};
	let {
		bars,
		money,
		title
	}: {
		bars: Bar[];
		money: (cents: number) => string;
		title: string;
	} = $props();

	// The SVG is drawn at its real pixel width, so text stays the same size at any width.
	// Before the first measurement (and on the server) it assumes 600px.
	let measured = $state(0);
	const W = $derived(measured > 0 ? measured : 600);
	const H = 160;
	const PAD = 44;
	const BASE = H - 20;
	const TOP = 22;
	const GAP = 2;
	/** Rough width of one character of 11-12px system-ui text, for fitting labels. */
	const CHAR = 6.6;
	const textWidth = (t: string) => t.length * CHAR;

	// Refunds after pickup can make a part negative: it is drawn as nothing, and the readout keeps the true figure.
	const booth = (b: Bar) => Math.max(0, b.boothCents);
	const orders = (b: Bar) => Math.max(0, b.ordersCents);
	const max = $derived(niceMax(Math.max(0, ...bars.map((b) => booth(b) + orders(b)))));
	const grid = $derived(gridValues(max));
	const slot = $derived((W - PAD) / Math.max(1, bars.length));
	const bw = $derived(Math.max(2, Math.min(34, slot * 0.55)));
	const scale = (cents: number) => (cents / max) * (BASE - TOP);
	// Label every bar when the labels fit; otherwise every 2nd, 5th, 7th... so they never overlap.
	const labelEvery = $derived.by(() => {
		const widest = Math.max(0, ...bars.map((b) => textWidth(b.label))) + 6;
		const need = Math.ceil(widest / slot);
		if (need <= 1) return 1;
		return [2, 5, 7, 10, 14, 15, 30].find((n) => n >= need) ?? need;
	});
	const xOf = (i: number) => PAD + slot * i + (slot - bw) / 2;
	const topOf = (b: Bar) => {
		const hb = scale(booth(b));
		const ho = scale(orders(b));
		return BASE - hb - (ho > 0 ? ho + (hb > 0 ? GAP : 0) : 0);
	};

	/** Splits a readout into lines that fit the chart, breaking after ": " and between " · " parts. */
	function wrap(readout: string, width: number): string[] {
		const cut = readout.indexOf(': ');
		const parts =
			cut < 0
				? readout.split(' · ')
				: [readout.slice(0, cut + 1), ...readout.slice(cut + 2).split(' · ')];
		const lines: string[] = [];
		for (const part of parts) {
			const last = lines.at(-1);
			const joined =
				last === undefined ? part : last.endsWith(':') ? `${last} ${part}` : `${last} · ${part}`;
			if (last !== undefined && textWidth(joined) + 12 <= width) lines[lines.length - 1] = joined;
			else lines.push(part);
		}
		return lines;
	}

	function topRounded(x: number, y: number, w: number, h: number, r: number): string {
		r = Math.min(r, h, w / 2);
		return `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`;
	}

	let active = $state<string | null>(null);
</script>

<div class="chart" bind:clientWidth={measured}>
	<div class="legend">
		<span><i class="sw booth"></i>Booth sales</span>
		<span><i class="sw orders"></i>Orders</span>
	</div>
	<svg width={W} height={H} viewBox="0 0 {W} {H}" role="img" aria-label={title}>
		{#each grid as g (g)}
			{@const y = BASE - scale(g)}
			<line x1={PAD} x2={W} y1={y} y2={y} class="grid" />
			<text x="0" y={y + 4} class="tick">{money(g)}</text>
		{/each}
		{#each bars as b, i (b.key)}
			{@const x = xOf(i)}
			{@const hb = scale(booth(b))}
			{@const ho = scale(orders(b))}
			<a
				href={b.href}
				aria-label={b.readout}
				onmouseenter={() => (active = b.key)}
				onmouseleave={() => (active = null)}
				onfocus={() => (active = b.key)}
				onblur={() => (active = null)}
			>
				<rect x={PAD + slot * i} y="0" width={slot} height={H} fill="transparent" />
				{#if hb > 0}
					{#if ho > 0}
						<rect {x} y={BASE - hb} width={bw} height={hb} class="booth" />
					{:else}
						<path d={topRounded(x, BASE - hb, bw, hb, 4)} class="booth" />
					{/if}
				{/if}
				{#if ho > 0}
					<path d={topRounded(x, BASE - hb - ho - (hb > 0 ? GAP : 0), bw, ho, 4)} class="orders" />
				{/if}
				{#if i % labelEvery === 0}
					<text x={x + bw / 2} y={H - 5} text-anchor="middle" class="xlabel">{b.label}</text>
				{/if}
			</a>
		{/each}
		{#each bars as b, i (b.key)}
			{#if active === b.key}
				{@const lines = wrap(b.readout, W)}
				{@const tw = Math.min(W, Math.max(...lines.map(textWidth)) + 14)}
				{@const th = lines.length * 15 + 7}
				{@const tx = Math.min(W - tw, Math.max(0, xOf(i) + bw / 2 - tw / 2))}
				{@const ty = Math.max(0, topOf(b) - th - 6)}
				<g class="tip" pointer-events="none">
					<rect x={tx} y={ty} width={tw} height={th} rx="4" />
					{#each lines as line, n (n)}
						<text x={tx + tw / 2} y={ty + 15 + n * 15} text-anchor="middle">{line}</text>
					{/each}
				</g>
			{/if}
		{/each}
	</svg>
	<table class="sr-only">
		<caption>{title}</caption>
		<thead>
			<tr><th>Day</th><th>Booth sales</th><th>Orders</th><th>Summary</th></tr>
		</thead>
		<tbody>
			{#each bars as b (b.key)}
				<tr>
					<th scope="row">{b.label}</th>
					<td>{money(b.boothCents)}</td>
					<td>{money(b.ordersCents)}</td>
					<td>{b.readout}</td>
				</tr>
			{/each}
		</tbody>
	</table>
</div>

<style>
	.chart {
		min-width: 0;
		/* The screen-reader table is as wide as its text; clip it so it can't make the page scroll sideways. */
		position: relative;
		overflow-x: clip;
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
	.sw.booth,
	rect.booth,
	path.booth {
		background: var(--accent);
		fill: var(--accent);
	}
	.sw.orders,
	path.orders {
		background: var(--chart-orders);
		fill: var(--chart-orders);
	}
	svg {
		display: block;
		/* Before it is measured the chart assumes 600px; never let that push a phone sideways. */
		max-width: 100%;
		overflow: visible;
	}
	svg text {
		font-family: system-ui, sans-serif;
	}
	.grid {
		stroke: var(--border);
	}
	.tick {
		font-size: 11px;
		fill: var(--text-dim);
	}
	.xlabel {
		font-size: 11px;
		fill: var(--text-dim);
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
		font-size: 11px;
		fill: var(--bg);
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
