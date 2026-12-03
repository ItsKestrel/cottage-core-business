<script lang="ts">
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head><title>Settings</title></svelte:head>

<a class="back" href="/more">← More</a>
<h1>Settings</h1>

<div class="groups">
	{#each data.groups as group (group.title)}
		<section class="card" aria-labelledby="g-{group.title.replaceAll(' ', '-')}">
			<h2 id="g-{group.title.replaceAll(' ', '-')}">{group.title}</h2>
			<ul>
				{#each group.rows as row (row.label)}
					<li>
						<a
							href={row.href}
							class:failed={row.state === 'failed'}
							target={row.href.startsWith('https://') ? '_blank' : undefined}
							rel={row.href.startsWith('https://') ? 'noopener noreferrer' : undefined}
						>
							<span class="label">{row.label}</span>
							<span class="value">{row.value}</span>
							<span class="chev" aria-hidden="true">›</span>
						</a>
					</li>
				{/each}
			</ul>
		</section>
	{/each}
</div>

<style>
	.back {
		display: none;
		align-items: center;
		min-height: 44px;
	}
	@media (max-width: 639.98px) {
		.back {
			display: inline-flex;
		}
	}
	.groups {
		display: grid;
		grid-template-columns: 1fr;
		gap: 0.75rem;
		align-items: start;
	}
	@media (min-width: 640px) {
		.groups {
			grid-template-columns: 1fr 1fr;
		}
	}
	.card {
		min-width: 0;
		border: 1px solid var(--border);
		border-radius: 10px;
		padding: 0.6rem 0.8rem;
		background: var(--bg);
	}
	h2 {
		margin: 0 0 0.25rem;
		font-size: 0.8rem;
		text-transform: uppercase;
		letter-spacing: 0.05em;
		color: var(--text-dim, var(--text));
	}
	ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	li a {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		min-height: 48px;
		border-bottom: 1px solid var(--border);
		text-decoration: none;
		color: var(--text);
	}
	li:last-child a {
		border-bottom: 0;
	}
	.label {
		flex: none;
	}
	.value {
		flex: 1;
		min-width: 0;
		text-align: right;
		color: var(--text-dim, var(--text));
		overflow-wrap: anywhere;
	}
	.chev {
		color: var(--text-dim, var(--text));
	}
	a.failed .value {
		color: var(--warn);
	}
</style>
