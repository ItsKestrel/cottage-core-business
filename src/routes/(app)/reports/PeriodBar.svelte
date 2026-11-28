<script lang="ts">
	import { containsToday, type Period } from '../../../lib/report-period';

	let {
		period,
		prevHref,
		nextHref,
		base,
		today,
		extra
	}: {
		period: Period;
		prevHref: string;
		nextHref: string;
		base: string;
		/** The business date; when the period holds it, the switch opens the day, week, month or year around it. */
		today?: string;
		/** Extra query params (e.g. `cat=abc`) that survive switching the period. */
		extra?: string;
	} = $props();

	const kinds = [
		['day', 'Day'],
		['week', 'Week'],
		['month', 'Month']
	] as const;
	const anchor = $derived(today && containsToday(period, today) ? today : period.from);
	const href = (kind: string) => `${base}?p=${kind}&d=${anchor}${extra ? `&${extra}` : ''}`;
	const inMore = $derived(period.kind === 'year' || period.kind === 'range');
</script>

<div class="bar">
	<nav class="seg" aria-label="Period">
		{#each kinds as [kind, label] (kind)}
			<a href={href(kind)} aria-current={period.kind === kind ? 'page' : undefined}>{label}</a>
		{/each}
	</nav>
	<details class="more">
		<summary class:on={inMore}>More</summary>
		<div class="menu">
			<a href={href('year')} aria-current={period.kind === 'year' ? 'page' : undefined}>Year</a>
			<form method="GET" action={base}>
				<input type="hidden" name="p" value="range" />
				{#if extra}
					{#each new URLSearchParams(extra) as [k, v] (k)}
						<input type="hidden" name={k} value={v} />
					{/each}
				{/if}
				<label>From <input type="date" name="from" value={period.from} required /></label>
				<label>To <input type="date" name="to" value={period.to} required /></label>
				<button>Show</button>
			</form>
		</div>
	</details>
	<span class="nav">
		<a href={prevHref} aria-label="Previous">‹</a>
		<span class="label">{period.label}</span>
		<a href={nextHref} aria-label="Next">›</a>
	</span>
</div>

<style>
	.bar {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
	.seg {
		display: inline-flex;
		border: 1px solid var(--border);
		border-radius: 8px;
		overflow: hidden;
	}
	.seg a,
	summary {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		padding: 0 0.9rem;
		color: var(--text);
		text-decoration: none;
	}
	.seg a + a {
		border-left: 1px solid var(--border);
	}
	.seg a[aria-current='page'],
	summary.on {
		background: var(--accent);
		color: var(--accent-text);
		font-weight: 700;
	}
	.more {
		position: relative;
	}
	summary {
		border: 1px solid var(--border);
		border-radius: 8px;
		cursor: pointer;
		list-style: none;
	}
	summary::-webkit-details-marker {
		display: none;
	}
	summary::after {
		content: '▾';
		margin-left: 0.35rem;
		font-size: 0.8em;
	}
	.menu {
		position: absolute;
		right: 0;
		z-index: 5;
		margin-top: 4px;
		padding: 0.5rem 0.75rem;
		min-width: 13rem;
		background: var(--bg);
		border: 1px solid var(--border);
		border-radius: 10px;
		box-shadow: 0 4px 16px rgb(0 0 0 / 0.15);
	}
	.menu > a {
		display: flex;
		align-items: center;
		min-height: 44px;
		color: var(--text);
		font-weight: 600;
	}
	.menu > a[aria-current='page'] {
		color: var(--accent);
	}
	.menu form {
		border-top: 1px solid var(--border);
		padding-top: 0.5rem;
	}
	.menu label {
		font-size: 0.9rem;
		color: var(--text-dim);
		margin-bottom: 0.5rem;
	}
	.menu input {
		width: 100%;
	}
	.menu button {
		width: 100%;
	}
	.nav {
		display: inline-flex;
		align-items: center;
		color: var(--text-dim);
		white-space: nowrap;
	}
	.nav a {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-width: 44px;
		min-height: 44px;
		font-size: 1.25rem;
		color: var(--text-dim);
		text-decoration: none;
	}
	.label {
		color: var(--text);
		font-weight: 600;
	}
</style>
