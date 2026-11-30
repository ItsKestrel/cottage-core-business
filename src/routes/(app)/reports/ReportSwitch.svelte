<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { REPORTS, currentReport, reportHref } from '../../../lib/report-links';

	const current = $derived(currentReport(page.url.pathname));
</script>

<select
	class="switch"
	aria-label="Report"
	value={current}
	onchange={(e) => goto(reportHref(e.currentTarget.value, page.url.searchParams))}
>
	{#each REPORTS as r (r.path)}
		<option value={r.path} selected={r.path === current}>{r.label}</option>
	{/each}
</select>

<style>
	.switch {
		min-height: 44px;
		max-width: 100%;
		padding: 0 0.5rem;
		border: 1px solid var(--border);
		border-radius: 8px;
		background: var(--bg);
		color: var(--text);
		font-size: 0.9rem;
	}
	@media (min-width: 900px) {
		.switch {
			display: none;
		}
	}
</style>
