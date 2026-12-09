<script lang="ts">
	import { enhance } from '../../../../lib/backend/enhance';
	import type { SubmitFunction } from '$app/forms';
	import type { PageData } from './$types';

	let {
		movements,
		showVoided,
		errors
	}: {
		movements: PageData['movements'];
		showVoided: boolean;
		/** The void action's field errors, if its last post failed. */
		errors: Record<string, string>;
	} = $props();

	// A no-JS post lands back on History, with voided entries still shown if they were.
	const voidAction = $derived(`?tab=history&/void${showVoided ? '&voided=1' : ''}`);

	let pending = $state(false);
	const send: SubmitFunction = () => {
		pending = true;
		return async ({ update }) => {
			try {
				await update({ reset: false });
			} finally {
				pending = false;
			}
		};
	};
</script>

<p>
	<a class="textlink" href={showVoided ? '?tab=history' : '?tab=history&voided=1'}>
		{showVoided ? 'Hide voided entries' : 'Show voided entries'}
	</a>
</p>
{#if errors.reason}<p role="alert">{errors.reason}</p>{/if}
{#if errors.movement}<p role="alert">{errors.movement}</p>{/if}
{#if errors.id}<p role="alert">{errors.id}</p>{/if}
{#if movements.length === 0}
	<p class="dim">Nothing recorded yet.</p>
{:else}
	<ul class="history">
		{#each movements as m (m.id)}
			<li class:voided={m.voided}>
				<span>
					{m.date} - {m.type}
					{#if m.qtyText}- {m.qtyText}{/if}
					{#if m.costText}- {m.costText}{/if}
					{#if m.note}- {m.note}{/if}
					{#if m.voided}
						<em>(Voided: {m.voidReason})</em>
					{:else if m.expenseId}
						<a class="textlink" href="/expenses/{m.expenseId}">View expense</a>
					{:else if m.sessionId}
						<a class="textlink" href="/sessions/{m.sessionId}">View make session</a>
					{:else if m.packId}
						<a class="textlink" href="/sessions/pack/{m.packId}">View pack</a>
					{:else if m.lotId}
						<a class="textlink" href="?tab=lots#lot-{m.lotId}">View lot</a>
					{/if}
				</span>
				{#if !m.voided && !m.expenseId && !m.sessionId && !m.packId && !m.lotId}
					<details>
						<summary>Void...</summary>
						<form method="post" action={voidAction} use:enhance={send}>
							<input type="hidden" name="id" value={m.id} />
							<label>
								Reason
								<input name="reason" required autocomplete="off" />
							</label>
							<button type="submit" disabled={pending}>Void entry</button>
						</form>
					</details>
				{/if}
			</li>
		{/each}
	</ul>
{/if}

<style>
	.history {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.history li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.25rem 0.75rem;
		min-height: 44px;
		padding: 0.25rem 0;
		border-bottom: 1px solid var(--border);
	}
	.history li > span {
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.voided {
		color: var(--text-dim);
	}
	summary {
		display: flex;
		align-items: center;
		min-height: 44px;
		cursor: pointer;
		color: var(--accent);
	}
	.dim {
		color: var(--text-dim);
	}
</style>
