<script lang="ts">
	import type { Snippet } from 'svelte';
	import { page } from '$app/state';
	import { platform } from '../impl/platform';
	import LockButton from './LockButton.svelte';
	import SignOutForm from './SignOutForm.svelte';
	import ThemeToggle from './ThemeToggle.svelte';
	import { countText, type Nav, type NavItem } from '../nav';
	import { REPORTS, currentReport, reportHref } from '../report-links';

	let {
		businessName,
		displayName,
		openOrders,
		nav,
		children
	}: {
		businessName: string;
		displayName: string;
		openOrders: number;
		nav: Nav;
		children: Snippet;
	} = $props();

	// Checkout enters Selling mode, so it is never preloaded: see src/lib/backend/selling/visit.ts.
	const preload = (href: string) => (href === '/sell' ? 'off' : undefined);
	// Read aloud as "Orders, 3 open"; the badge itself is decoration.
	const ariaLabel = (item: NavItem) =>
		item.href === '/orders' && openOrders > 0 ? `${item.label}, ${openOrders} open` : undefined;
	const active = (href: string) =>
		href === '/' ? page.url.pathname === '/' : page.url.pathname.startsWith(href);
	// The nested report list only shows on report pages; the Make layout shares this shell.
	const inReports = $derived(
		page.url.pathname === '/reports' || page.url.pathname.startsWith('/reports/')
	);
	const reportNow = $derived(currentReport(page.url.pathname));
</script>

{#snippet badge(href: string)}
	{#if href === '/orders' && openOrders > 0}
		<span class="count" aria-hidden="true">{countText(openOrders)}</span>
	{/if}
{/snippet}

<div class="shell">
	<header class="topbar">{businessName}</header>
	<aside class="sidebar" aria-label="Sidebar">
		<div class="biz">{businessName}</div>
		<nav aria-label="Main">
			{#each nav.top as item (item.href)}
				<a
					href={item.href}
					class:on={active(item.href)}
					aria-label={ariaLabel(item)}
					data-sveltekit-preload-data={preload(item.href)}
				>
					{item.label}
					{@render badge(item.href)}
				</a>
			{/each}
			{#if nav.kitchen.length > 0}<div class="grp">Kitchen</div>{/if}
			{#each nav.kitchen as item (item.href)}
				<a href={item.href} class:on={active(item.href)}>{item.label}</a>
			{/each}
			{#if nav.business.length > 0}<div class="grp">Business</div>{/if}
			{#each nav.business as item (item.href)}
				<a
					href={item.href}
					class:on={active(item.href) && !(item.href === '/reports' && inReports)}
					class:parent={item.href === '/reports' && inReports}
				>
					{item.label}
				</a>
				{#if item.href === '/reports' && inReports}
					<div class="sub" role="group" aria-label="Reports">
						{#each REPORTS as r (r.path)}
							<a
								href={reportHref(r.path, page.url.searchParams)}
								class:on={r.path === reportNow}
								aria-current={r.path === reportNow ? 'page' : undefined}
							>
								{r.label}
							</a>
						{/each}
					</div>
				{/if}
			{/each}
		</nav>
		<div class="bottom">
			{#if nav.settings}
				<a href={nav.settings.href} class:on={active(nav.settings.href)}>{nav.settings.label}</a>
			{/if}
			{#if !platform.singleUser}
				<div class="who">{displayName}</div>
				<a href="/account/password" class:on={active('/account/password')}>Change password</a>
			{/if}
			<ThemeToggle />
			<LockButton class="quiet" />
			{#if !platform.singleUser}<SignOutForm quiet />{/if}
		</div>
	</aside>

	<main class="content">{@render children()}</main>

	<nav class="tabbar" aria-label="Tabs">
		{#each nav.tabs as item (item.href)}
			<a
				href={item.href}
				class:on={active(item.href)}
				aria-label={ariaLabel(item)}
				data-sveltekit-preload-data={preload(item.href)}
			>
				{item.label}
				{@render badge(item.href)}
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
		background: var(--accent);
		color: var(--accent-text);
		font-weight: 700;
	}
	.tabbar .count {
		margin-left: 0.25rem;
	}
	.count {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		box-sizing: border-box;
		min-width: 16px;
		height: 16px;
		padding: 0 4px;
		border-radius: 8px;
		background: var(--accent);
		color: var(--accent-text);
		font-size: 0.7rem;
		font-weight: 700;
		line-height: 1;
	}
	a.on .count {
		background: var(--accent-text);
		color: var(--accent);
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
		.sidebar a.parent {
			font-weight: 700;
		}
		.sub {
			display: flex;
			flex-direction: column;
			margin-left: 0.6rem;
		}
		.sidebar .sub a {
			min-height: 36px;
			border-left: 2px solid var(--border);
			border-radius: 0 6px 6px 0;
			font-size: 0.9rem;
		}
		.sidebar .sub a.on {
			border-left-color: var(--accent);
		}
		.sidebar a.on {
			background: var(--accent);
			color: var(--accent-text);
			font-weight: 700;
		}
		.sidebar .count {
			margin-left: auto;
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
		.bottom > :global(form) {
			display: contents;
		}
		.bottom :global(button.quiet) {
			width: 100%;
			text-align: left;
			background: transparent;
			color: var(--text);
			border: 0;
		}
	}
</style>
