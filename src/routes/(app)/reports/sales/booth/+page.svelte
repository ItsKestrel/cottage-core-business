<script lang="ts">
	import DownloadLink from '../../../../../lib/components/DownloadLink.svelte';
	import CategoryBars from '../../../../../lib/components/reports/CategoryBars.svelte';
	import HourBars from '../../../../../lib/components/reports/HourBars.svelte';
	import PeriodBar from '../../PeriodBar.svelte';
	import ReportSwitch from '../../ReportSwitch.svelte';
	import TillCard from '../../../../../lib/components/TillCard.svelte';
	import { enhance } from '../../../../../lib/backend/enhance';
	import type { ActionDataOf } from '../../../../../lib/backend/types';
	import type { PageProps } from './$types';

	let {
		data,
		form: result
	}: PageProps & { form: ActionDataOf<typeof import('./page.backend').actions> } = $props();

	const trend = (sub: string | null) =>
		sub?.startsWith('▲') ? 'up' : sub?.startsWith('▼') ? 'down' : '';
	let form: HTMLFormElement | undefined = $state();
</script>

<svelte:head><title>Booth sales</title></svelte:head>

<div class="page">
	<div class="nav">
		<a class="back" href={data.backHref}>← Sales</a>
		<span class="end">
			<ReportSwitch />
			<DownloadLink class="csv" href={data.csvHref}>Download CSV</DownloadLink>
		</span>
	</div>
	<div class="top">
		<h1>Booth sales</h1>
		<PeriodBar
			period={data.period}
			prevHref={data.prevHref}
			nextHref={data.nextHref}
			base="/reports/sales/booth"
			today={data.today}
			extra={data.extra}
		/>
	</div>

	<div class="tiles">
		{#each data.tiles as t, i (t.label)}
			<div class="tile" class:extra={i > 0}>
				<div class="l">{t.label}</div>
				<div class="v">{t.value}</div>
				{#if t.sub}<div class="s {trend(t.sub)}">{t.sub}</div>{/if}
				{#if i === 0}<div class="s phone-only">{data.summaryLine}</div>{/if}
			</div>
		{/each}
	</div>

	<div class="trends">
		<section class="card">
			<h2>Busiest times</h2>
			{#if data.hours.length === 0}
				<p class="dim">No sales in this period</p>
			{:else}
				<HourBars hours={data.hours} title="Booth sales by hour, {data.period.label}" />
			{/if}
		</section>
		<section class="card">
			<h2>How people paid</h2>
			{#if data.payments.length === 0}
				<p class="dim">No sales in this period</p>
			{:else}
				<CategoryBars rows={data.payments} />
			{/if}
		</section>
		<section class="card">
			<h2>By event</h2>
			{#if data.events.length === 0}
				<p class="dim">No sales in this period</p>
			{:else}
				<CategoryBars rows={data.events} />
			{/if}
		</section>
	</div>

	<form class="filters" method="GET" action="/reports/sales/booth" bind:this={form}>
		{#each data.periodFields as f (f.name)}
			<input type="hidden" name={f.name} value={f.value} />
		{/each}
		<input
			type="search"
			name="q"
			value={data.filter.q}
			placeholder="Search products…"
			aria-label="Search products"
		/>
		<select name="pay" aria-label="Payment" onchange={() => form?.requestSubmit()}>
			<option value="">Payment: All</option>
			{#each data.paymentOptions as p (p)}
				<option value={p} selected={data.filter.pay === p}>{p}</option>
			{/each}
			{#if data.filter.pay && !data.paymentOptions.includes(data.filter.pay)}
				<option value={data.filter.pay} selected>{data.filter.pay} (none this period)</option>
			{/if}
		</select>
		<select name="event" aria-label="Event" onchange={() => form?.requestSubmit()}>
			<option value="">Event: All</option>
			<option value="none" selected={data.filter.event === 'none'}>No event</option>
			{#each data.eventOptions as e (e.id)}
				<option value={e.id} selected={data.filter.event === e.id}>{e.name}</option>
			{/each}
			{#if data.filter.event && data.filter.event !== 'none' && !data.eventOptions.some((e) => e.id === data.filter.event)}
				<option value={data.filter.event} selected>Event (none this period)</option>
			{/if}
		</select>
		<button type="submit">Apply</button>
	</form>
	{#if data.clears.length > 0}
		<div class="clears">
			{#each data.clears as c (c.href)}
				<a class="chip" href={c.href} aria-label="Clear {c.label}">{c.label} ✕</a>
			{/each}
		</div>
	{/if}

	{#if data.till}
		<div class="till">
			<TillCard
				till={data.till}
				title={data.till.title}
				action="?/till"
				error={result && 'tillError' in result ? result.tillError : null}
				saved={!!result && 'tillSaved' in result}
				{enhance}
			/>
		</div>
	{/if}

	{#if data.emptyText}
		<p class="dim empty">{data.emptyText}</p>
	{/if}
	{#each data.days as d (d.ymd)}
		<section class="day">
			<h2 class="dayhead"><span>{d.heading}</span><span class="sum">{d.summary}</span></h2>
			{#each d.sales as s (s.id)}
				<a class="sale" class:void={s.voided} href={s.href}>
					<span class="t">{s.time}</span>
					<span class="items">
						{s.items}{#if s.voided}<span class="pill">Voided</span>{/if}
					</span>
					<span class="pay">{s.paymentLabel}</span>
					<span class="m">{s.totalText}</span>
				</a>
			{/each}
		</section>
	{/each}
	{#if data.truncatedText}<p class="dim">{data.truncatedText}</p>{/if}
</div>

<style>
	.page {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
		min-width: 0;
	}
	.nav {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
	}
	.end {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}
	.back,
	.nav :global(.csv) {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		color: var(--text-dim);
		text-decoration: none;
		font-size: 0.9rem;
	}
	.top {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 0.5rem;
		justify-content: space-between;
	}
	h1 {
		font-size: 1.2rem;
		margin: 0;
	}
	.tiles {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 0.6rem;
	}
	.tile {
		min-width: 0;
		border: 1px solid var(--border);
		border-radius: 10px;
		padding: 0.5rem 0.75rem;
		background: var(--bg);
	}
	.tile .l,
	.tile .s {
		font-size: 0.8rem;
		color: var(--text-dim);
	}
	.tile .s.up {
		color: var(--badge-3);
	}
	.tile .s.down {
		color: var(--warn);
	}
	.tile .v {
		font-size: 1.4rem;
		font-weight: 700;
		font-variant-numeric: tabular-nums;
	}
	.phone-only {
		display: none;
	}
	.trends {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 0.6rem;
		align-items: start;
	}
	.card {
		border: 1px solid var(--border);
		border-radius: 10px;
		padding: 0.6rem 0.75rem;
		background: var(--bg);
		min-width: 0;
	}
	.card h2 {
		margin: 0 0 0.4rem;
		font-size: 0.95rem;
	}
	.dim {
		color: var(--text-dim);
		font-size: 0.85rem;
		margin: 0;
	}
	.empty {
		text-align: center;
	}
	.filters {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
	.filters input[type='search'] {
		flex: 1 1 12rem;
		min-width: 0;
		min-height: 44px;
	}
	.filters select,
	.filters button {
		min-height: 44px;
	}
	.filters select {
		min-width: 0;
		max-width: 100%;
	}
	.clears {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
	.chip {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		padding: 0 0.8rem;
		border: 1px solid var(--accent);
		border-radius: 999px;
		color: var(--text);
		text-decoration: none;
		font-size: 0.9rem;
	}
	.day {
		min-width: 0;
		border: 1px solid var(--border);
		border-radius: 10px;
		overflow: hidden;
		background: var(--bg);
	}
	.dayhead {
		display: flex;
		justify-content: space-between;
		gap: 0.75rem;
		margin: 0;
		padding: 0.4rem 0.75rem;
		font-size: 0.9rem;
		background: var(--border);
	}
	.dayhead .sum {
		font-weight: 400;
		white-space: nowrap;
		font-variant-numeric: tabular-nums;
	}
	.sale {
		display: grid;
		grid-template-columns: 5rem 1fr auto 5.5rem;
		gap: 0.6rem;
		align-items: center;
		min-height: 44px;
		padding: 0.25rem 0.75rem;
		border-top: 1px solid var(--border);
		color: var(--text);
		text-decoration: none;
		font-size: 0.9rem;
	}
	.sale:first-of-type {
		border-top: 0;
	}
	.sale .t,
	.sale .pay {
		color: var(--text-dim);
	}
	.sale .m {
		text-align: right;
		font-variant-numeric: tabular-nums;
		font-weight: 600;
	}
	.sale .items {
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.sale.void .items,
	.sale.void .m {
		text-decoration: line-through;
		color: var(--text-dim);
	}
	.pill {
		display: inline-block;
		margin-left: 0.4rem;
		padding: 0 0.45rem;
		border-radius: 999px;
		background: var(--warn);
		color: var(--bg);
		font-size: 0.7rem;
		text-decoration: none;
	}
	@media (max-width: 640px) {
		.tiles {
			grid-template-columns: minmax(0, 1fr);
		}
		.tile.extra {
			display: none;
		}
		.phone-only {
			display: block;
		}
		.trends {
			grid-template-columns: minmax(0, 1fr);
		}
		/* Two lines: the amount and payment, then the time and items. */
		.sale {
			grid-template-columns: auto 1fr;
			grid-template-areas:
				'm pay'
				't items';
			justify-items: start;
			padding: 0.4rem 0.75rem;
		}
		.sale .m {
			grid-area: m;
			text-align: left;
		}
		.sale .pay {
			grid-area: pay;
		}
		.sale .t {
			grid-area: t;
			font-size: 0.8rem;
		}
		.sale .items {
			grid-area: items;
			font-size: 0.8rem;
			color: var(--text-dim);
		}
	}
</style>
