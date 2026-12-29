<script lang="ts">
	import { platform } from '../impl/platform';
	import { transport } from '../impl/transport';
	import { lockAction } from '../offline/lock-policy';
	import { checkConnection, seller } from '../offline/seller.svelte';
	import { makeReturnOf, unlockUrl } from '../return-to';

	// minutes <= 0 arms no lock timer (Make pages set to never lock) but still pings, so the
	// server keeps seeing activity. pingUrl is the area's keepalive: '/make/keepalive' on Make
	// pages, so baking activity never counts as app activity.
	let { minutes, pingUrl = '/keepalive' }: { minutes: number; pingUrl?: string } = $props();

	let form: HTMLFormElement;
	let returnTo: HTMLInputElement;

	/** A lock came due with no signal: it fires when the connection is back. */
	let due = false;
	const OFFLINE_RECHECK_MS = 30_000;

	// A lock on a Make page comes back to it after unlocking (the server re-checks the value).
	// With no signal the lock page can't load. In Selling mode the screen must stay usable, so
	// the lock waits: it re-arms, and fires on the next online event. Anywhere else the page's
	// data leaves the screen instead; the PIN is asked once back online.
	let locking = false;
	async function lock() {
		if (locking) return;
		if (platform.lock) {
			// The device locks itself: no connection to check for, and nothing to wait for.
			clearTimeout(timer);
			platform.lock(makeReturnOf(location.pathname, location.search));
			return;
		}
		locking = true;
		try {
			const since = lastActivity;
			// A stale offline flag must not hold the lock off: confirm while the browser is online.
			if (navigator.onLine !== false) await checkConnection();
			// Used while checking: the timer has been re-armed.
			if (lastActivity !== since) return;
			const action = lockAction({
				path: location.pathname,
				onLine: navigator.onLine !== false,
				connection: seller.connection
			});
			clearTimeout(timer);
			if (action === 'defer') {
				due = true;
				timer = setTimeout(() => void lock(), OFFLINE_RECHECK_MS);
				return;
			}
			due = false;
			if (action === 'clear') {
				location.replace('/offline.html');
				return;
			}
			returnTo.value = makeReturnOf(location.pathname, location.search) ?? '';
			form.submit();
		} finally {
			locking = false;
		}
	}
	let timer: ReturnType<typeof setTimeout> | undefined;
	let lastActivity = Date.now();

	function arm() {
		clearTimeout(timer);
		due = false;
		if (minutes <= 0) return;
		const remaining = minutes * 60_000 - (Date.now() - lastActivity);
		if (remaining <= 0) void lock();
		else timer = setTimeout(() => void lock(), remaining);
	}

	let lastPing = Date.now();

	// Tell the server the user is still here, so a long read or form fill is not locked
	// out from under them. Only real activity calls this, never timers or visibility.
	function ping() {
		if (platform.lock) return;
		const interval = minutes > 0 ? Math.min(60_000, (minutes * 60_000) / 4) : 60_000;
		if (Date.now() - lastPing < interval) return;
		lastPing = Date.now();
		transport
			.request(pingUrl, { method: 'POST', redirect: 'manual' })
			.then((res) => {
				// Only a redirect (locked or signed out) means the session is gone. Server errors,
				// e.g. during a restart, are ignored and retried on the next activity.
				if (res.type === 'opaqueredirect')
					window.location.assign(unlockUrl(makeReturnOf(location.pathname, location.search)));
			})
			.catch(() => {});
	}

	function activity() {
		lastActivity = Date.now();
		arm();
		ping();
	}

	// Visibility changes are not activity: on wake, lock if the idle time already passed.
	function visibility() {
		if (document.visibilityState === 'visible') arm();
	}

	async function online() {
		if (!due) return;
		// The browser says it's back: confirm before posting, so a stale offline flag clears.
		await checkConnection();
		if (due) await lock();
	}

	$effect(() => {
		lastActivity = Date.now();
		lastPing = Date.now();
		arm();
		const events = ['pointerdown', 'pointermove', 'keydown', 'scroll'];
		for (const e of events) window.addEventListener(e, activity, { passive: true, capture: true });
		document.addEventListener('visibilitychange', visibility);
		window.addEventListener('online', online);
		return () => {
			window.removeEventListener('online', online);
			clearTimeout(timer);
			for (const e of events) window.removeEventListener(e, activity, { capture: true });
			document.removeEventListener('visibilitychange', visibility);
		};
	});
</script>

<!-- Plain (non-enhanced) form so the page fully reloads and its data is dropped. -->
<form method="post" action="/lock" bind:this={form} hidden>
	<input type="hidden" name="returnTo" bind:this={returnTo} />
</form>
