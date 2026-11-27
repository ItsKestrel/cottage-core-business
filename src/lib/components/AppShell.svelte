<script lang="ts">
	import type { Snippet } from 'svelte';
	import { page } from '$app/state';
	import ThemeToggle from './ThemeToggle.svelte';
	import { topItems, kitchenItems, businessItems, settingsItem, tabItems } from '../nav';

	let {
		businessName,
		displayName,
		children
	}: { businessName: string; displayName: string; children: Snippet } = $props();

	// Checkout enters Selling mode, so it is never preloaded: see src/routes/sell/+layout.server.ts.
	const preload = (href: string) => (href === '/sell' ? 'off' : undefined);
	const active = (href: string) =>
		href === '/' ? page.url.pathname === '/' : page.url.pathname.startsWith(href);
</script>

<div class="shell">
	<header class="topbar">{businessName}</header>
	<aside class="sidebar" aria-label="Sidebar">
		<div class="biz">{businessName}</div>
		<nav aria-label="Main">
			{#each topItems as item (item.href)}
				<a
					href={item.href}
					class:on={active(item.href)}
					data-sveltekit-preload-data={preload(item.href)}
				>
					{item.label}
				</a>
			{/each}
			<div class="grp">Kitchen</div>
			{#each kitchenItems as item (item.href)}
				<a href={item.href} class:on={active(item.href)}>{item.label}</a>
			{/each}
			<div class="grp">Business</div>
			{#each businessItems as item (item.href)}
				<a href={item.href} class:on={active(item.href)}>{item.label}</a>
			{/each}
		</nav>
		<div class="bottom">
			<a href={settingsItem.href} class:on={active(settingsItem.href)}>{settingsItem.label}</a>
			<div class="who">{displayName}</div>
			<ThemeToggle />
			<form method="post" action="/lock"><button type="submit" class="quiet">Lock</button></form>
			<form method="post" action="/logout">
				<button type="submit" class="quiet">Sign out</button>
			</form>
		</div>
	</aside>

	<main class="content">{@render children()}</main>

	<nav class="tabbar" aria-label="Tabs">
		{#each tabItems as item (item.href)}
			<a
				href={item.href}
				class:on={active(item.href)}
				data-sveltekit-preload-data={preload(item.href)}
			>
				{item.label}
			</a>
		{/each}
	</nav>
</div>

<style>
	.shell {
		min-height: 100dvh;
	}
	.sidebar {
		display: none;
	}
	.topbar {
		padding: 0.75rem 1rem;
		font-weight: 700;
		background: var(--surface-alt);
		border-bottom: 1px solid var(--border);
	}
	.content {
		padding: 1rem 1rem 5.5rem;
		max-width: 60rem;
	}
	.tabbar {
		position: fixed;
		inset: auto 0 0 0;
		display: flex;
		background: var(--surface-alt);
		border-top: 1px solid var(--border);
		padding-bottom: env(safe-area-inset-bottom);
	}
	.tabbar a {
		flex: 1;
		min-height: 56px;
		display: flex;
		align-items: center;
		justify-content: center;
		color: var(--text);
		text-decoration: none;
		font-size: 0.9rem;
	}
	.tabbar a.on {
		background: var(--accent-soft);
		font-weight: 700;
	}
	@media (min-width: 900px) {
		.shell {
			display: flex;
		}
		.tabbar,
		.topbar {
			display: none;
		}
		.sidebar {
			display: flex;
			flex-direction: column;
			width: 12rem;
			flex-shrink: 0;
			min-height: 100dvh;
			position: sticky;
			top: 0;
			height: 100dvh;
			overflow-y: auto;
			background: var(--surface-alt);
			padding: 0.75rem 0.5rem;
		}
		.content {
			flex: 1;
			min-width: 0;
			padding: 1.5rem;
		}
		.biz {
			font-weight: 700;
			padding: 0.25rem 0.5rem 0.75rem;
		}
		nav,
		.bottom {
			display: flex;
			flex-direction: column;
		}
		.bottom {
			margin-top: auto;
		}
		.sidebar a {
			min-height: 44px;
			display: flex;
			align-items: center;
			padding: 0 0.5rem;
			border-radius: 6px;
			color: var(--text);
			text-decoration: none;
		}
		.sidebar a.on {
			background: var(--accent-soft);
			font-weight: 600;
		}
		.grp {
			font-size: 0.7rem;
			text-transform: uppercase;
			color: var(--text-dim);
			padding: 0.75rem 0.5rem 0.25rem;
		}
		.who {
			font-size: 0.8rem;
			color: var(--text-dim);
			padding: 0.5rem;
		}
		.sidebar form {
			display: contents;
		}
		.quiet {
			width: 100%;
			text-align: left;
			background: transparent;
			color: var(--text);
			border: 0;
		}
	}
</style>
