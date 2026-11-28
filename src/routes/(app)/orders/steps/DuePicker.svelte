<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { dayText } from '../../../../lib/order-text';
	import {
		addDays,
		dayOfMonth,
		isMonth,
		monthGrid,
		monthTitle,
		shiftMonth
	} from '../../../../lib/month-grid';

	// A month to pick the due date from, with days that already have an event or order shaded.
	// Every busy day from today on comes with the page, so Prev and Next need no request.
	let {
		value = $bindable(''),
		today,
		busy
	}: { value?: string; today: string; busy: Record<string, string[]> } = $props();

	const monthOf = (d: string) => d.slice(0, 7);
	let shown = $state(untrack(() => monthOf(isMonth(monthOf(value)) ? value : today)));
	// Typing a date in another month shows that month.
	let lastValue = untrack(() => value);
	$effect(() => {
		if (value !== lastValue) {
			lastValue = value;
			if (isMonth(monthOf(value)) && monthOf(value) !== shown) shown = monthOf(value);
		}
	});

	const days = $derived(monthGrid(shown));
	// The one day that takes Tab: the chosen day, else today, else the 1st of the month.
	const focusDay = $derived(
		[value, today, `${shown}-01`].find((d) => monthOf(d) === shown) ?? `${shown}-01`
	);
	let grid = $state<HTMLElement>();

	function label(d: string): string {
		const on = busy[d] ?? [];
		return dayText(d) + (d === today ? ', today' : '') + (on.length ? `: ${on.join(', ')}` : '');
	}

	async function moveTo(d: string) {
		if (monthOf(d) !== shown) shown = monthOf(d);
		await tick();
		grid?.querySelector<HTMLElement>(`[data-date="${d}"]`)?.focus();
	}

	function onkeydown(e: KeyboardEvent, d: string) {
		const weekday = new Date(`${d}T00:00:00Z`).getUTCDay();
		const to: Record<string, () => string> = {
			ArrowLeft: () => addDays(d, -1),
			ArrowRight: () => addDays(d, 1),
			ArrowUp: () => addDays(d, -7),
			ArrowDown: () => addDays(d, 7),
			Home: () => addDays(d, -weekday),
			End: () => addDays(d, 6 - weekday),
			PageUp: () => sameDayIn(d, -1),
			PageDown: () => sameDayIn(d, 1)
		};
		const next = to[e.key];
		if (!next) return;
		e.preventDefault();
		void moveTo(next());
	}

	/** The same day of the month `n` months away, or that month's last day. */
	function sameDayIn(d: string, n: number): string {
		const m = shiftMonth(monthOf(d), n);
		const last = monthGrid(m).filter((x) => monthOf(x) === m).length;
		return `${m}-${String(Math.min(dayOfMonth(d), last)).padStart(2, '0')}`;
	}
</script>

<div class="picker">
	<div class="head">
		<button
			type="button"
			class="nav"
			aria-label="Previous month"
			onclick={() => (shown = shiftMonth(shown, -1))}
		>
			‹
		</button>
		<b aria-live="polite">{monthTitle(shown)}</b>
		<button
			type="button"
			class="nav"
			aria-label="Next month"
			onclick={() => (shown = shiftMonth(shown, 1))}
		>
			›
		</button>
	</div>
	<div class="days" role="group" aria-label="Pick a day, {monthTitle(shown)}" bind:this={grid}>
		{#each ['S', 'M', 'T', 'W', 'T', 'F', 'S'] as w, i (i)}
			<span class="hd" aria-hidden="true">{w}</span>
		{/each}
		{#each days as d (d)}
			<button
				type="button"
				class="day"
				class:out={monthOf(d) !== shown}
				class:busy={(busy[d]?.length ?? 0) > 0}
				class:today={d === today}
				data-date={d}
				tabindex={d === focusDay ? 0 : -1}
				aria-pressed={d === value}
				aria-label={label(d)}
				onclick={() => (value = d)}
				onkeydown={(e) => onkeydown(e, d)}
			>
				{dayOfMonth(d)}
			</button>
		{/each}
	</div>
	<p class="hint">Shaded days already have an event or order.</p>
</div>

<style>
	.picker {
		border: 1px solid var(--border);
		border-radius: 10px;
		padding: 0.4rem 0.5rem 0.5rem;
		background: var(--bg);
	}
	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		margin-bottom: 0.25rem;
	}
	.nav {
		min-width: 44px;
		padding: 0 0.5rem;
		border: 1px solid var(--border);
		border-radius: 8px;
		background: var(--surface-alt);
		color: var(--text);
		font-size: 1.2rem;
	}
	.days {
		display: grid;
		grid-template-columns: repeat(7, minmax(0, 1fr));
		gap: 1px;
		text-align: center;
	}
	.hd {
		color: var(--text-dim);
		font-size: 0.8rem;
		font-weight: 700;
		padding: 0.1rem 0;
	}
	.day {
		min-height: 44px;
		min-width: 0;
		padding: 0;
		border-radius: 6px;
		background: transparent;
		color: var(--text);
		font-weight: 500;
	}
	.day.out {
		color: var(--text-dim);
	}
	.day.busy {
		background: color-mix(in srgb, var(--accent-2) 20%, var(--bg));
	}
	.day.today {
		box-shadow: inset 0 0 0 2px var(--accent-2);
	}
	.day[aria-pressed='true'] {
		background: var(--accent);
		color: var(--accent-text);
		font-weight: 800;
	}
	.day:focus-visible,
	.nav:focus-visible {
		outline: 3px solid var(--accent-2);
		outline-offset: 1px;
	}
	.hint {
		margin: 0.35rem 0 0;
		color: var(--text-dim);
		font-size: 0.85rem;
	}
</style>
