<script lang="ts">
	let { minutes }: { minutes: number } = $props();

	let form: HTMLFormElement;
	let timer: ReturnType<typeof setTimeout> | undefined;

	function reset() {
		clearTimeout(timer);
		timer = setTimeout(() => form.submit(), minutes * 60_000);
	}

	$effect(() => {
		reset();
		const events = ['pointerdown', 'pointermove', 'keydown', 'scroll', 'visibilitychange'];
		for (const e of events) window.addEventListener(e, reset, { passive: true, capture: true });
		return () => {
			clearTimeout(timer);
			for (const e of events) window.removeEventListener(e, reset, { capture: true });
		};
	});
</script>

<!-- Plain (non-enhanced) form so the page fully reloads and its data is dropped. -->
<form method="post" action="/lock" bind:this={form} hidden></form>
