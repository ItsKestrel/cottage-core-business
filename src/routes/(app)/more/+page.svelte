<script lang="ts">
	import SignOutForm from '../../../lib/components/SignOutForm.svelte';
	import ThemeToggle from '../../../lib/components/ThemeToggle.svelte';
	import { kitchenItems, businessItems, settingsItem } from '../../../lib/nav';
</script>

<svelte:head><title>More</title></svelte:head>

<h1>More</h1>
{#each [{ label: 'Kitchen', items: kitchenItems }, { label: 'Business', items: businessItems }, { label: 'Account', items: [settingsItem] }] as group (group.label)}
	<h2>{group.label}</h2>
	<ul>
		{#each group.items as item (item.href)}
			<li><a href={item.href}>{item.label}</a></li>
		{/each}
	</ul>
{/each}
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
