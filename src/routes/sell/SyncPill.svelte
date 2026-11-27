<script lang="ts">
	import { pillOf } from '../../lib/offline/pill';
	import { seller } from '../../lib/offline/seller.svelte';

	let { now, onopen }: { now: number; onopen: () => void } = $props();

	const pill = $derived(
		pillOf({
			connection: seller.connection,
			waiting: seller.entries.length,
			oldestAt: seller.entries.length ? Math.min(...seller.entries.map((e) => e.createdAt)) : null,
			now
		})
	);
</script>

<!-- Always on the bar: online/offline, how many are waiting, and louder as they get older. -->
<button
	type="button"
	class="sync {pill.tone}"
	aria-label={pill.text}
	aria-haspopup="dialog"
	data-tone={pill.tone}
	onclick={onopen}
>
	<span class="dot" aria-hidden="true"></span>
	<!-- On a phone each part takes its own line, so the pill fits beside today's count. -->
	<span class="txt">
		{#each pill.text.split(' · ') as part, i (i)}
			<span class="part" class:sep={i > 0}>{part}</span>
		{/each}
	</span>
</button>

<style>
	.sync {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		min-height: 44px;
		min-width: 0;
		max-width: 100%;
		box-sizing: border-box;
		padding: 0 0.8rem;
		border: 0;
		border-radius: 999px;
		background: color-mix(in srgb, var(--accent-text) 18%, transparent);
		color: var(--accent-text);
		font: inherit;
		font-size: 0.95rem;
		font-weight: 600;
		white-space: nowrap;
		cursor: pointer;
	}
	.txt {
		display: inline-flex;
		min-width: 0;
		overflow: hidden;
	}
	.sep::before {
		content: '\00a0·\00a0';
	}
	.dot {
		flex: none;
		width: 0.5rem;
		height: 0.5rem;
		border-radius: 50%;
		background: currentColor;
	}
	.warn {
		background: var(--warn);
		color: var(--bg);
	}
	.danger {
		background: var(--danger);
		color: var(--bg);
	}
	@media (max-width: 639px) {
		.sync {
			flex: 1;
			justify-content: center;
			overflow: hidden;
			padding: 0 0.35rem;
			border-radius: 14px;
			font-size: 0.72rem;
			line-height: 1.15;
			text-align: center;
		}
		.dot {
			display: none;
		}
		.txt {
			flex-direction: column;
		}
		.sep::before {
			content: none;
		}
		.part {
			white-space: normal;
		}
	}
</style>
