<script lang="ts">
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head><title>Events</title></svelte:head>

<h1>Events</h1>
<p><a class="button" href="/events/new">New event</a></p>

{#snippet list(rows: PageProps['data']['upcoming'])}
	<ul class="list">
		{#each rows as e (e.id)}
			<li>
				<a href="/events/{e.id}">
					<strong>{e.name}</strong>
					<span class="dim">
						{e.dateText}{e.timeText ? ` · ${e.timeText}` : ''}{e.location
							? ` · ${e.location}`
							: ''}{e.taxText ? ` · ${e.taxText}` : ''}
					</span>
				</a>
			</li>
		{/each}
	</ul>
{/snippet}

<h2>Upcoming</h2>
{#if data.upcoming.length}{@render list(data.upcoming)}{:else}<p class="dim">
		No upcoming events.
	</p>{/if}

{#if data.past.length}
	<h2>Past</h2>
	{@render list(data.past)}
{/if}

<style>
	.list {
		list-style: none;
		padding: 0;
		margin: 0;
	}
	.list a {
		display: flex;
		flex-direction: column;
		justify-content: center;
		min-height: 56px;
		border-bottom: 1px solid var(--border);
		text-decoration: none;
		color: var(--text);
	}
</style>
