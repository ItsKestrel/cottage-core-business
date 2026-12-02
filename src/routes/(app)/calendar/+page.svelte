<script lang="ts">
	import { afterNavigate } from '$app/navigation';
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import {
		readCalendarView,
		writeCalendarView,
		type CalendarView
	} from '../../../lib/calendar-view';
	import EventSheet from '../events/EventSheet.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	// The URL's ?view= wins; without one the device's remembered view is used.
	let remembered = $state<CalendarView>('list');
	onMount(() => (remembered = readCalendarView()));
	const view = $derived(data.view ?? remembered);

	const PAST_SHOWN = 10;
	let showAllPast = $state(false);
	const pastAt = $derived(data.day ? data.list.past.findIndex((r) => r.date === data.day) : -1);
	const pastShown = $derived(
		showAllPast || pastAt >= PAST_SHOWN ? data.list.past : data.list.past.slice(0, PAST_SHOWN)
	);

	// Opening a day from the month grid scrolls the list to it.
	afterNavigate(() => {
		if (!data.day) return;
		requestAnimationFrame(() =>
			document.querySelector(`[data-day="${data.day}"]`)?.scrollIntoView({ block: 'start' })
		);
	});

	// On a phone New event opens as a sheet; the link still works without the script and on wider screens.
	let hydrated = $state(false);
	onMount(() => (hydrated = true));
	let creating = $state(false);
	function openNew(e: MouseEvent) {
		if (!hydrated || !window.matchMedia(PHONE).matches) return;
		e.preventDefault();
		creating = true;
	}

	// On a phone the month grid fills the screen down to the tabs, its rows sharing the height.
	const PHONE = '(max-width: 639.98px)';
	let gridEl = $state<HTMLElement>();
	let fill = $state<number | null>(null);
	function measure() {
		if (!gridEl || !window.matchMedia(PHONE).matches) {
			fill = null;
			return;
		}
		const top = gridEl.getBoundingClientRect().top + window.scrollY;
		const tabs = document.querySelector<HTMLElement>('nav.tabbar');
		// The tabs are fixed to the bottom of the screen (and hidden on wide screens).
		const tabsHeight =
			tabs && getComputedStyle(tabs).display !== 'none' ? tabs.getBoundingClientRect().height : 0;
		fill = Math.floor(
			Math.max(window.innerHeight - top - tabsHeight - 8, data.month.weeks * 52 + 24)
		);
	}
	$effect(() => {
		if (!gridEl) return;
		void data.month.weeks;
		measure();
		window.addEventListener('resize', measure);
		return () => window.removeEventListener('resize', measure);
	});

	const WEEKDAYS = [
		['Sun', 'S'],
		['Mon', 'M'],
		['Tue', 'T'],
		['Wed', 'W'],
		['Thu', 'T'],
		['Fri', 'F'],
		['Sat', 'S']
	];
	// The All | Events | Orders filter rides along in every link on the page.
	const showQ = $derived(data.show === 'all' ? '' : `&show=${data.show}`);
	const monthHref = (m: string) => `/calendar?view=month&month=${m}${showQ}`;
	/** This page's own URL, with only the filter changed. */
	function showHref(show: string) {
		const q = new URLSearchParams(page.url.search);
		if (show === 'all') q.delete('show');
		else q.set('show', show);
		const text = q.toString();
		return `/calendar${text ? `?${text}` : ''}`;
	}
	const SHOWS = [
		['all', 'All'],
		['events', 'Events'],
		['orders', 'Orders']
	] as const;
	const noneText = $derived(data.show === 'events' ? 'No events' : 'No orders');
</script>

<svelte:head><title>Calendar</title></svelte:head>

<div class="calendar" class:is-month={view === 'month'}>
	<div class="top">
		{#if view === 'month'}
			<div class="monthnav">
				<a class="btn alt arrow" href={monthHref(data.month.prev)} aria-label="Previous month">‹</a>
				<h1>{data.month.title}</h1>
				<a class="btn alt arrow" href={monthHref(data.month.next)} aria-label="Next month">›</a>
				<!-- Beside the arrows on wider screens; on a phone it sits by the switch below. -->
				<a class="btn alt today-wide" href={monthHref(data.month.thisMonth)}>Today</a>
			</div>
		{:else}
			<h1>Calendar</h1>
		{/if}
		<div class="tools">
			<nav class="seg" aria-label="View">
				<a
					href="/calendar?view=list{showQ}"
					aria-current={view === 'list' ? 'page' : undefined}
					onclick={() => writeCalendarView('list')}
				>
					List
				</a>
				<a
					href={monthHref(data.month.month)}
					aria-current={view === 'month' ? 'page' : undefined}
					onclick={() => writeCalendarView('month')}
				>
					Month
				</a>
			</nav>
			{#if view === 'month'}
				<a class="btn alt today-narrow" href={monthHref(data.month.thisMonth)}>Today</a>
			{/if}
			<a class="btn new" href={data.newEventHref} aria-label="New event" onclick={openNew}>
				<span class="wide">+ New event</span><span class="narrow">+ Event</span>
			</a>
		</div>
	</div>
	<nav class="seg filter" aria-label="Show">
		{#each SHOWS as [value, label] (value)}
			<a href={showHref(value)} aria-current={data.show === value ? 'page' : undefined}>{label}</a>
		{/each}
	</nav>

	<EventSheet
		title="New event"
		open={creating}
		onclose={() => (creating = false)}
		action="/events/new"
		values={{
			name: '',
			date: data.today,
			startTime: '',
			endTime: '',
			location: '',
			boothFee: '',
			taxRatePercent: '',
			notes: ''
		}}
		submitLabel="Save event"
	/>

	{#snippet entry(r: (typeof data.list.days)[number]['rows'][number], dateText: string | null)}
		<a class="ln" class:hl={!!data.day && r.date === data.day} href={r.href}>
			<span class="what">
				<span class="line1">
					{#if dateText}<span class="dim">{dateText} ·</span>{/if}
					<span class="kind {r.kind}">{r.kind === 'event' ? 'Event' : 'Order'}</span>
					<strong>{r.title}</strong>
				</span>
				{#if r.sub}<span class="dim">{r.sub}</span>{/if}
			</span>
			<span class="tags">
				{#if r.rightText}
					<span class="bal">{r.rightText}</span>{#if r.rightIsSales}<span class="dim">
							sales
						</span>{/if}
				{/if}
				{#if r.overdue}<span class="overdue">Overdue</span>{/if}
				{#if r.statusText}<span class="status {r.status}">{r.statusText}</span>{/if}
				{#if r.balanceText}<span class="bal">{r.balanceText}</span>{/if}
			</span>
		</a>
	{/snippet}

	{#if view === 'month'}
		<div
			class="grid"
			bind:this={gridEl}
			style:--weeks={data.month.weeks}
			style:height={fill === null ? null : `${fill}px`}
		>
			{#each WEEKDAYS as [long, short], i (i)}
				<div class="dh" aria-hidden="true">
					<span class="wide">{long}</span><span class="narrow">{short}</span>
				</div>
			{/each}
			{#each data.month.grid as c (c.date)}
				<a
					class="d"
					class:out={c.out}
					class:today={c.today}
					href="/calendar?view=list&day={c.date}{showQ}"
					data-date={c.date}
					aria-current={c.today ? 'date' : undefined}
					aria-label={c.label +
						(c.today ? ', today' : '') +
						(c.chips.length ? `: ${c.chips.map((ch) => ch.title).join(', ')}` : '')}
				>
					<span class="n">{c.day}</span>
					{#each c.chips.slice(0, 3) as ch, i (ch.key)}
						<span
							class="chip {ch.kind}"
							class:late={ch.late}
							class:cancelled={ch.cancelled}
							class:third={i === 2}
						>
							<span class="full">{ch.title}</span><span class="short">{ch.short}</span>
						</span>
					{/each}
					{#if c.chips.length > 3}<span class="more wide">+{c.chips.length - 3} more</span>{/if}
					{#if c.chips.length > 2}<span class="more narrow">+{c.chips.length - 2}</span>{/if}
				</a>
			{/each}
		</div>
	{:else}
		<div class="list">
			{#if data.list.overdue.length}
				<section class="group" aria-labelledby="overdue-h">
					<h2 class="day warn" id="overdue-h">Overdue</h2>
					{#each data.list.overdue as r (r.key)}
						<div data-day={r.date === data.day ? r.date : undefined}>
							{@render entry(r, r.dateText)}
						</div>
					{/each}
				</section>
			{/if}
			{#each data.list.days as g (g.date)}
				<section
					class="group"
					class:hl={g.date === data.day}
					data-day={g.date}
					aria-current={g.date === data.day ? 'date' : undefined}
					aria-labelledby="day-{g.date}"
				>
					<h2 class="day" id="day-{g.date}">{g.label}</h2>
					{#each g.rows as r (r.key)}
						{@render entry(r, null)}
					{:else}
						<p class="dim nothing">Nothing on this day.</p>
					{/each}
				</section>
			{/each}
			{#if !data.list.overdue.length && !data.list.days.length}
				<p class="dim">{data.show === 'all' ? 'Nothing coming up.' : noneText}</p>
			{/if}

			{#if data.list.past.length}
				<section class="past" aria-labelledby="past-h">
					<h2 class="day dim" id="past-h">Past</h2>
					{#each pastShown as r (r.key)}
						<div
							data-day={r.date === data.day ? r.date : undefined}
							aria-current={r.date === data.day ? 'date' : undefined}
						>
							{#if r.empty}
								<p class="ln hl dim nothing">{r.dateText} · Nothing on this day.</p>
							{:else}
								{@render entry(r, r.dateText)}
							{/if}
						</div>
					{/each}
					{#if pastShown.length < data.list.past.length}
						<button type="button" class="btn alt" onclick={() => (showAllPast = true)}>
							Show more
						</button>
					{/if}
				</section>
			{/if}
		</div>
	{/if}
</div>

<style>
	.top {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem 1rem;
		margin-bottom: 0.75rem;
	}
	h1 {
		margin: 0;
		font-size: 1.5rem;
	}
	.monthnav {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}
	.monthnav h1 {
		min-width: 10ch;
		text-align: center;
	}
	.filter {
		margin-bottom: 0.75rem;
	}
	.new {
		background: var(--accent);
		color: var(--accent-text);
		border-color: var(--accent);
	}
	.tools {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		margin-left: auto;
	}
	.btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-height: 44px;
		padding: 0.4rem 1rem;
		border: 1px solid var(--border);
		border-radius: 8px;
		background: var(--surface-alt);
		color: var(--text);
		font-weight: 700;
		text-decoration: none;
		box-sizing: border-box;
	}
	.arrow {
		min-width: 44px;
		padding: 0.4rem 0.6rem;
		font-size: 1.25rem;
	}
	/* The List | Month switch: two links, the current one filled. */
	.seg {
		display: inline-flex;
		border: 1px solid var(--border);
		border-radius: 8px;
		overflow: hidden;
	}
	.seg a {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		padding: 0 1rem;
		color: var(--text);
		text-decoration: none;
	}
	.seg a + a {
		border-left: 1px solid var(--border);
	}
	.seg a[aria-current='page'] {
		background: var(--accent);
		color: var(--accent-text);
		font-weight: 700;
	}

	/* List */
	.day {
		margin: 0.75rem 0 0.1rem;
		font-size: 1rem;
		font-weight: 800;
	}
	.day.warn {
		color: var(--warn);
	}
	.group {
		border-radius: 10px;
	}
	.group.hl,
	.ln.hl {
		background: var(--accent-soft);
		box-shadow: inset 0 0 0 2px var(--accent);
	}
	.group.hl {
		padding: 0.1rem 0.6rem 0.3rem;
		margin: 0.5rem -0.6rem 0;
	}
	/* A highlighted row on its own (overdue or past): inset like the highlighted day. */
	.ln.hl {
		padding-inline: 0.6rem;
		margin-inline: -0.6rem;
		border-radius: 8px;
	}
	.group.hl .ln.hl {
		padding-inline: 0;
		margin-inline: 0;
		border-radius: 0;
		background: none;
		box-shadow: none;
	}
	[data-day] {
		scroll-margin-top: 1rem;
	}
	.ln {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.25rem 0.75rem;
		min-height: 52px;
		padding: 0.35rem 0;
		border-bottom: 1px solid var(--border);
		color: var(--text);
		text-decoration: none;
		box-sizing: border-box;
	}
	.past .ln {
		opacity: 0.85;
	}
	.what {
		display: flex;
		flex-direction: column;
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.line1 {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.15rem 0.4rem;
	}
	.dim {
		color: var(--text-dim);
		font-size: 0.9rem;
	}
	.nothing {
		margin: 0.25rem 0 0.4rem;
	}
	p.ln {
		margin: 0;
		padding-left: 0.5rem;
		border-radius: 6px;
	}
	.kind {
		font-size: 0.75rem;
		font-weight: 800;
		border-radius: 5px;
		padding: 0.05rem 0.4rem;
	}
	.kind.event,
	.chip.event {
		background: color-mix(in srgb, var(--accent-2) 18%, var(--bg));
		color: var(--text);
	}
	.kind.order,
	.chip.order {
		background: var(--accent-soft);
		color: var(--text);
	}
	.tags {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.4rem;
	}
	.status,
	.overdue {
		display: inline-block;
		border-radius: 999px;
		padding: 0.1rem 0.6rem;
		font-size: 0.85rem;
		font-weight: 700;
		white-space: nowrap;
		background: var(--surface-alt);
	}
	.status.confirmed {
		background: color-mix(in srgb, var(--accent-2) 18%, var(--bg));
	}
	.status.prepping {
		background: var(--warn-soft);
	}
	.status.ready {
		background: color-mix(in srgb, var(--badge-3) 22%, var(--bg));
	}
	.status.cancelled {
		color: var(--text-dim);
	}
	.overdue {
		background: var(--warn-soft);
		border: 1px solid var(--warn);
	}
	.bal {
		font-weight: 700;
		white-space: nowrap;
	}
	.past .btn {
		margin-top: 0.5rem;
	}

	/* Month */
	.grid {
		display: grid;
		grid-template-columns: repeat(7, minmax(0, 1fr));
		grid-template-rows: auto repeat(var(--weeks), minmax(5.5rem, 1fr));
		gap: 2px;
		font-size: 0.8rem;
	}
	.dh {
		text-align: center;
		color: var(--text-dim);
		font-weight: 700;
		padding: 0.15rem 0;
	}
	.narrow,
	.short {
		display: none;
	}
	.d {
		display: flex;
		flex-direction: column;
		min-width: 0;
		min-height: 44px;
		padding: 0.15rem 0.25rem;
		border: 1px solid var(--border);
		border-radius: 6px;
		background: var(--bg);
		color: var(--text);
		text-decoration: none;
		overflow: hidden;
		box-sizing: border-box;
	}
	.d.out {
		background: var(--surface-alt);
		color: var(--text-dim);
	}
	.d.today {
		outline: 2px solid var(--accent);
		outline-offset: -1px;
	}
	.d:focus-visible {
		outline: 3px solid var(--accent-2);
		outline-offset: -2px;
	}
	.n {
		font-weight: 700;
	}
	.chip {
		display: block;
		margin-top: 2px;
		padding: 0 0.2rem;
		border-radius: 4px;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		font-size: 0.75rem;
		line-height: 1.35;
	}
	.chip.late {
		background: var(--warn-soft);
		box-shadow: inset 2px 0 0 var(--warn);
		font-weight: 700;
	}
	.chip.cancelled {
		text-decoration: line-through;
		color: var(--text-dim);
	}
	.more {
		margin-top: 2px;
		color: var(--text-dim);
		font-size: 0.72rem;
		white-space: nowrap;
	}
	.more.narrow {
		display: none;
	}

	.today-narrow {
		display: none;
	}
	@media (max-width: 639.98px) {
		.today-wide {
			display: none;
		}
		.today-narrow {
			display: inline-flex;
		}
		.monthnav {
			flex: 1 1 100%;
			justify-content: space-between;
		}
		.monthnav h1 {
			font-size: 1.2rem;
		}
		.tools {
			flex: 1 1 100%;
			justify-content: space-between;
		}
		/* Before the page's script measures it, roughly the screen below the bar. */
		.grid {
			height: calc(100dvh - 19rem);
			grid-template-rows: auto repeat(var(--weeks), minmax(44px, 1fr));
			font-size: 0.7rem;
		}
		.wide,
		.full,
		.chip.third,
		.more.wide {
			display: none;
		}
		.narrow,
		.short {
			display: inline;
		}
		.more.narrow {
			display: block;
		}
		.d {
			padding: 0.1rem 0.15rem;
		}
		.chip {
			font-size: 0.62rem;
			text-overflow: clip;
			padding: 0 0.1rem;
		}
	}
</style>
