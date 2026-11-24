<script lang="ts">
	let { minutes }: { minutes: number } = $props();

	let form: HTMLFormElement;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let lastActivity = Date.now();

	function arm() {
		clearTimeout(timer);
		const remaining = minutes * 60_000 - (Date.now() - lastActivity);
		if (remaining <= 0) form.submit();
		else timer = setTimeout(() => form.submit(), remaining);
	}

	let lastPing = Date.now();

	// Tell the server the user is still here, so a long read or form fill is not locked
	// out from under them. Only real activity calls this, never timers or visibility.
	function ping() {
		const interval = Math.min(60_000, (minutes * 60_000) / 2);
		if (Date.now() - lastPing < interval) return;
		lastPing = Date.now();
		fetch('/keepalive', { method: 'POST', redirect: 'manual' })
			.then((res) => {
				// A redirect (locked or signed out) means the server no longer trusts this page.
				if (res.status !== 204) window.location.assign('/unlock');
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

	$effect(() => {
		lastActivity = Date.now();
		lastPing = Date.now();
		arm();
		const events = ['pointerdown', 'pointermove', 'keydown', 'scroll'];
		for (const e of events) window.addEventListener(e, activity, { passive: true, capture: true });
		document.addEventListener('visibilitychange', visibility);
		return () => {
			clearTimeout(timer);
			for (const e of events) window.removeEventListener(e, activity, { capture: true });
			document.removeEventListener('visibilitychange', visibility);
		};
	});
</script>

<!-- Plain (non-enhanced) form so the page fully reloads and its data is dropped. -->
<form method="post" action="/lock" bind:this={form} hidden></form>
