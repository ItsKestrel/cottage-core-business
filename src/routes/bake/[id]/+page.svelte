<script lang="ts">
	import { onMount } from 'svelte';
	import IdleLock from '../../../lib/components/IdleLock.svelte';
	import Toast from '../../../lib/components/Toast.svelte';
	import { toast } from '../../../lib/toast.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const storageKey = $derived(`bake:${data.id}:${data.batches}`);
	let ticked = $state<Record<string, boolean>>({});
	let loadedKey = '';

	// Restore ticks for this recipe and batch count. Storage can be blocked: then ticks just
	// aren't kept.
	$effect(() => {
		const key = storageKey;
		let restored: Record<string, boolean> = {};
		try {
			const parsed = JSON.parse(sessionStorage.getItem(key) ?? '{}');
			if (parsed && typeof parsed === 'object') restored = parsed;
		} catch {
			// ignore
		}
		ticked = restored;
		loadedKey = key;
	});

	$effect(() => {
		const snapshot = JSON.stringify(ticked);
		if (loadedKey !== storageKey) return;
		try {
			sessionStorage.setItem(storageKey, snapshot);
		} catch {
			// ignore
		}
	});

	// Warn on opening, and again when the batch count changes. Baking is never blocked.
	$effect(() => {
		void storageKey;
		if (data.warnings.length)
			toast.show({ message: 'Check before baking', details: data.warnings, tone: 'warning' });
	});

	// Keep the screen on where the browser allows. Any failure is ignored.
	onMount(() => {
		let sentinel: WakeLockSentinel | null = null;
		let gone = false;
		const drop = (x: WakeLockSentinel | null | undefined) => void x?.release().catch(() => {});
		async function request() {
			if (gone) return;
			// One lock at a time: let go of the old one before asking again.
			drop(sentinel);
			sentinel = null;
			try {
				const s = await navigator.wakeLock?.request('screen');
				// A request still pending at destroy, or overtaken by a newer one, releases itself.
				if (gone || sentinel) drop(s);
				else sentinel = s ?? null;
			} catch {
				// ignore
			}
		}
		function visibility() {
			if (document.visibilityState === 'visible') void request();
		}
		void request();
		document.addEventListener('visibilitychange', visibility);
		return () => {
			gone = true;
			document.removeEventListener('visibilitychange', visibility);
			drop(sentinel);
			sentinel = null;
		};
	});

	const lineText = (l: { name: string; amount: string; unit: string }) =>
		`${l.amount} ${l.unit} ${l.name}`;
</script>

<svelte:head><title>Bake {data.name}</title></svelte:head>

<IdleLock minutes={data.lockMinutes} pingUrl="/bake/keepalive" />

<!-- No link preloading: a preload of an app page is an app-area request, and once the main
     auto-lock time has passed it would lock the session under a baker who never left. -->
<main class="bake" data-sveltekit-preload-data="off">
	<header>
		<p><a class="textlink" href="/recipes/{data.id}">Back to recipe</a></p>
		<h1>{data.name}</h1>
		{#if data.photo}
			<img class="photo" src="/bake/{data.id}/photo" alt="Photo of {data.name}" />
		{/if}
		<p class="dim">
			{data.batches}
			{data.batches === 1 ? 'batch' : 'batches'} - makes {data.yieldCount}
		</p>
	</header>

	{#if data.warnings.length}
		<section class="warning before" aria-labelledby="before-h">
			<h2 id="before-h">Before you bake</h2>
			<ul>
				{#each data.warnings as w, i (i)}<li>{w}</li>{/each}
			</ul>
		</section>
	{/if}

	{#if data.containers.length}
		<section aria-labelledby="prep-h">
			<h2 id="prep-h">Prep</h2>
			<ul class="rows">
				{#each data.containers as c (c.number)}
					<li>
						<label class="row">
							<input type="checkbox" bind:checked={ticked[`c${c.number}`]} />
							<span class="label">{c.number}: {c.name}</span>
						</label>
						{#if c.lines.length}
							<ul class="contents">
								{#each c.lines as l, i (i)}<li>{lineText(l)}</li>{/each}
							</ul>
						{/if}
					</li>
				{/each}
			</ul>
		</section>
	{/if}

	{#if data.duringBaking.length}
		<section aria-labelledby="during-h">
			<h2 id="during-h">During baking</h2>
			<ul class="rows">
				{#each data.duringBaking as l, i (i)}
					<li>
						<label class="row">
							<input type="checkbox" bind:checked={ticked[`d${i}`]} />
							<span class="label">{lineText(l)}</span>
						</label>
					</li>
				{/each}
			</ul>
		</section>
	{/if}

	{#if data.steps.length}
		<section aria-labelledby="method-h">
			<h2 id="method-h">Method</h2>
			<ol class="rows steps">
				{#each data.steps as step, i (i)}
					<li>
						<label class="row">
							<input type="checkbox" bind:checked={ticked[`s${i}`]} />
							<span class="label"><span class="num">{i + 1}.</span> {step}</span>
						</label>
					</li>
				{/each}
			</ol>
		</section>
	{/if}
</main>

<Toast />

<style>
	.photo {
		display: block;
		max-width: 100%;
		max-height: 16rem;
		border-radius: 6px;
		margin: 0.5rem 0;
	}
	.bake {
		max-width: 48rem;
		margin: 0 auto;
		padding: 0.5rem 1rem 8rem;
		font-size: 20px;
		line-height: 1.45;
		overflow-wrap: anywhere;
	}
	header p {
		margin: 0;
	}
	h1 {
		margin: 0.25rem 0;
		font-size: 1.6em;
	}
	h2 {
		font-size: 1.2em;
		margin: 1.5rem 0 0.5rem;
	}
	.dim {
		color: var(--text-dim);
	}
	.before {
		margin-top: 1rem;
		padding: 0.5rem 1rem;
		border: 1px solid var(--warn);
		border-left-width: 4px;
		border-radius: 8px;
		background: var(--warn-soft);
	}
	.before h2 {
		margin-top: 0.25rem;
	}
	.before ul {
		margin: 0 0 0.5rem;
		padding-left: 1.25rem;
	}
	.rows {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.rows > li {
		border-bottom: 1px solid var(--border);
	}
	.row {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		min-height: 56px;
		margin: 0;
		padding: 0.25rem 0;
		cursor: pointer;
	}
	.row input {
		flex-shrink: 0;
		width: 44px;
		height: 44px;
		margin: 0;
		accent-color: var(--accent);
	}
	.row:has(input:checked) .label {
		color: var(--text-dim);
		text-decoration: line-through;
	}
	.contents {
		margin: 0 0 0.5rem;
		padding-left: calc(44px + 0.75rem + 1.25rem);
	}
	.contents li {
		padding: 0.5rem 0;
	}
	.num {
		font-weight: 600;
	}
</style>
