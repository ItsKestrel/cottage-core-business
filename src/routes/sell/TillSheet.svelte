<script lang="ts">
	import { onMount } from 'svelte';
	import { parseMoney } from '../../lib/money';
	import { newId } from '../../lib/new-id';
	import { enqueue, syncNow } from '../../lib/offline/seller.svelte';
	import { deviceTillKey, rememberTillStart } from '../../lib/offline/till';

	/**
	 * The till's starting cash and closing count, saved on this device like a sale. The count is
	 * blind: expected cash and over/short are on the event's page, out of helpers' sight.
	 */
	let {
		mode,
		eventId,
		day,
		started,
		onskip,
		onclose
	}: {
		/** `start`: the opening question. `till`: the Till pill's sheet. */
		mode: 'start' | 'till';
		eventId: string | null;
		/** The device's business day, the till's when there is no event. */
		day: string;
		started: boolean;
		onskip?: () => void;
		onclose: () => void;
	} = $props();

	const AMOUNT = 'Enter an amount like 100 or 100.00';
	let start = $state('');
	let counted = $state('');
	let problem = $state<{ field: 'start' | 'counted'; text: string } | null>(null);
	let saving = $state(false);
	let countSaved = $state(false);
	let sheet = $state<HTMLElement>();
	onMount(() => sheet?.querySelector('input')?.focus());

	const centsOf = (text: string): number | null => {
		try {
			const c = parseMoney(text);
			return c === null || c < 0 ? null : c;
		} catch {
			return null;
		}
	};

	async function save(field: 'start' | 'counted', e: SubmitEvent) {
		e.preventDefault();
		if (saving) return;
		const cents = centsOf(field === 'start' ? start : counted);
		if (cents === null) {
			problem = { field, text: AMOUNT };
			return;
		}
		problem = null;
		saving = true;
		try {
			await enqueue({ kind: 'till', id: newId(), eventId, day, field, cents, at: Date.now() });
		} catch {
			problem = { field, text: "Couldn't save on this device" };
			return;
		} finally {
			saving = false;
		}
		if (field === 'start')
			rememberTillStart(deviceTillKey(eventId ? { id: eventId } : null, day), day);
		void syncNow();
		if (field === 'counted') {
			countSaved = true;
			counted = '';
		} else if (mode === 'start') onclose();
		else start = '';
	}
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div
	class="sheet-wrap"
	onclick={(e) => e.target === e.currentTarget && !saving && (onskip ?? onclose)()}
	onkeydown={(e) => e.key === 'Escape' && !saving && (onskip ?? onclose)()}
>
	<div class="sheet" bind:this={sheet} role="dialog" aria-modal="true" aria-labelledby="till-h">
		<h2 id="till-h">{mode === 'start' ? 'Starting cash in the till?' : 'Till'}</h2>
		{#if mode === 'start' || !started}
			<form onsubmit={(e) => save('start', e)}>
				<label>
					Starting cash
					<input bind:value={start} inputmode="decimal" autocomplete="off" />
				</label>
				{#if problem?.field === 'start'}<p role="alert">{problem.text}</p>{/if}
				<div class="acts">
					<button type="submit" disabled={saving}>
						{mode === 'start' ? 'Save' : 'Save starting cash'}
					</button>
					{#if mode === 'start'}
						<button type="button" class="plain" disabled={saving} onclick={onskip}>Skip</button>
					{/if}
				</div>
			</form>
		{/if}
		{#if mode === 'till'}
			<form class="count" onsubmit={(e) => save('counted', e)}>
				<h3>Count the till</h3>
				<label>
					Counted
					<input
						bind:value={counted}
						inputmode="decimal"
						autocomplete="off"
						oninput={() => (countSaved = false)}
					/>
				</label>
				{#if problem?.field === 'counted'}<p role="alert">{problem.text}</p>{/if}
				{#if countSaved}<p role="status">Count saved</p>{/if}
				<div class="acts">
					<button type="submit" disabled={saving}>Save count</button>
					<button type="button" class="plain" disabled={saving} onclick={onclose}>Close</button>
				</div>
			</form>
		{/if}
	</div>
</div>

<style>
	input {
		width: 100%;
		font-size: 1.3rem;
	}
	.count {
		margin-top: 1rem;
	}
	h3 {
		margin: 0 0 0.5rem;
		font-size: 1rem;
	}
	p {
		margin: 0.5rem 0 0;
	}
</style>
