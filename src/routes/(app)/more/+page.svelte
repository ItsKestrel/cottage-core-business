<script lang="ts">
	import SignOutForm from '../../../lib/components/SignOutForm.svelte';
	import ThemeToggle from '../../../lib/components/ThemeToggle.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const groups = $derived(
		[
			{ label: 'Kitchen', items: data.nav.kitchen },
			{ label: 'Business', items: data.nav.business },
			{ label: 'Account', items: data.nav.settings ? [data.nav.settings] : [] }
		].filter((g) => g.items.length > 0)
	);
</script>

<svelte:head><title>More</title></svelte:head>

<h1>More</h1>
{#each groups as group (group.label)}
	<h2>{group.label}</h2>
	<ul>
		{#each group.items as item (item.href)}
			<li><a href={item.href}>{item.label}</a></li>
		{/each}
	</ul>
{/each}
<p><a class="textlink" href="/account/password">Change password</a></p>
<div class="acct">
	<ThemeToggle />
	<form method="post" action="/lock"><button type="submit">Lock</button></form>
	<SignOutForm />
</div>

<style>
	h2 {
		font-size: 0.8rem;
		text-transform: uppercase;
		color: var(--text-dim);
		margin: 1rem 0 0.25rem;
	}
	ul {
		list-style: none;
		padding: 0;
		margin: 0;
	}
	li a {
		display: flex;
		align-items: center;
		min-height: 48px;
		border-bottom: 1px solid var(--border);
		text-decoration: none;
		color: var(--text);
	}
	.acct {
		display: flex;
		gap: 0.5rem;
		margin-top: 1.5rem;
	}
</style>
