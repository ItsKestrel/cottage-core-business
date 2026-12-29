<script lang="ts">
	import { flushSync, onDestroy, tick } from 'svelte';
	import { BAD_BARCODE, displayBarcode, normalizeBarcode, type BarcodeFormat } from '../barcodes';
	import { platform } from '../impl/platform';
	import { NO_CAMERA_HTTPS, cameraErrorMessage, createDeduper, loadDetector } from '../scanner';

	const MAX_FAILURES = 20;

	type ScanReply = { message?: string; keepOpen?: boolean } | void;

	let {
		label = 'Barcode',
		name,
		value = $bindable(''),
		continuous = false,
		id,
		onscan
	}: {
		label?: string;
		/** When set, the field submits with the surrounding form and keeps the scanned code. */
		name?: string;
		value?: string;
		continuous?: boolean;
		id: string;
		onscan: (code: string) => ScanReply;
	} = $props();

	let status = $state('');
	let error = $state('');
	let open = $state(false);
	let video = $state<HTMLVideoElement>();
	let doneButton = $state<HTMLButtonElement>();
	let input = $state<HTMLInputElement>();

	let stream: MediaStream | null = null;
	let timer: ReturnType<typeof setTimeout> | undefined;
	// Bumped on every open and close, so a slow camera start or detect after Done is dropped.
	let session = 0;
	// One per scanner, not per camera session: a code still in view when the camera reopens
	// (say, after answering "which item?") is not counted again.
	const seen = createDeduper();

	/** Hands an accepted code to the parent; returns whether the camera may stay open. */
	function accept(code: string): boolean {
		error = '';
		if (name) {
			value = displayBarcode(code);
			// The field's DOM value must be current before onscan submits the form.
			flushSync();
		}
		const reply = onscan(code);
		status = reply?.message ?? '';
		if (!name) value = '';
		return Boolean(reply?.keepOpen);
	}

	/** Takes one code from a camera; returns whether to go on scanning. */
	function read(raw: string, format: BarcodeFormat | undefined): boolean {
		const code = normalizeBarcode(raw, format);
		if (!code || !seen(code, performance.now())) return true;
		navigator.vibrate?.(50);
		const keepOpen = accept(code);
		return continuous && keepOpen;
	}

	let scanning = false;
	let destroyed = false;
	/** Scans with the device's own scanner, which draws over the page until it is done. */
	async function deviceScan(scan: NonNullable<typeof platform.scan>): Promise<void> {
		if (scanning) return;
		scanning = true;
		status = '';
		seen.reopen(performance.now());
		try {
			await scan((raw, format) => !destroyed && read(raw, format));
		} catch (e) {
			if (!destroyed) error = cameraErrorMessage(e);
		} finally {
			seen.close(performance.now());
			scanning = false;
		}
	}
	onDestroy(() => (destroyed = true));

	function onkeydown(e: KeyboardEvent) {
		if (e.key !== 'Enter') return;
		e.preventDefault();
		if (value.trim() === '') return;
		const code = normalizeBarcode(value);
		if (!code) {
			status = '';
			error = BAD_BARCODE;
			return;
		}
		accept(code);
	}

	/** Clears the progress line, e.g. once the form the scan submitted has its answer. */
	export function clearStatus() {
		status = '';
	}

	function stopCamera() {
		session++;
		seen.close(performance.now());
		clearTimeout(timer);
		timer = undefined;
		for (const track of stream?.getTracks() ?? []) track.stop();
		stream = null;
		if (video) video.srcObject = null;
		open = false;
	}

	export async function openCamera(): Promise<void> {
		error = '';
		if (platform.scan) return deviceScan(platform.scan);
		if (!navigator.mediaDevices?.getUserMedia) {
			error = NO_CAMERA_HTTPS;
			return;
		}
		if (open) return;
		const mine = ++session;
		open = true;
		status = '';
		try {
			const s = await navigator.mediaDevices.getUserMedia({
				video: { facingMode: 'environment' }
			});
			if (mine !== session) {
				for (const track of s.getTracks()) track.stop();
				return;
			}
			stream = s;
			await tick();
			doneButton?.focus();
			if (!video) return;
			video.srcObject = s;
			await video.play();
			const detector = await loadDetector();
			if (mine !== session) return;
			seen.reopen(performance.now());
			let failures = 0;
			const frame = async () => {
				if (mine !== session || !video) return;
				try {
					if (video.readyState >= 2) {
						const results = await detector.detect(video);
						if (mine !== session) return;
						failures = 0;
						for (const r of results) {
							if (!read(r.rawValue, r.format as BarcodeFormat)) {
								stopCamera();
								return;
							}
						}
					}
				} catch (e) {
					if (mine !== session) return;
					// A frame that fails to decode is skipped. A detector that is gone (the wasm
					// did not load) or keeps failing for about 3 seconds ends the camera with a message.
					const gone = e instanceof DOMException && e.name === 'NotSupportedError';
					if (gone || ++failures >= MAX_FAILURES) {
						stopCamera();
						error = cameraErrorMessage(e);
						return;
					}
				}
				if (mine === session) timer = setTimeout(frame, 150);
			};
			frame();
		} catch (e) {
			if (mine !== session) return;
			stopCamera();
			error = cameraErrorMessage(e);
		}
	}

	// A form reset (after a successful submit) also clears the old message.
	$effect(() => {
		const form = input?.form;
		if (!form) return;
		const onReset = () => {
			status = '';
			error = '';
		};
		form.addEventListener('reset', onReset);
		return () => form.removeEventListener('reset', onReset);
	});

	$effect(() => {
		const onVisibility = () => {
			if (document.visibilityState === 'hidden') stopCamera();
		};
		document.addEventListener('visibilitychange', onVisibility);
		return () => {
			document.removeEventListener('visibilitychange', onVisibility);
			stopCamera();
		};
	});
</script>

<div class="scanner">
	<label for={id}>{label}</label>
	<div class="row">
		<input
			{id}
			{name}
			bind:this={input}
			bind:value
			autocomplete="off"
			autocapitalize="off"
			spellcheck="false"
			enterkeyhint="enter"
			{onkeydown}
		/>
		<button type="button" onclick={openCamera}>Scan</button>
	</div>
	<p role="status" class="status">{status}</p>
	{#if error}<p role="alert">{error}</p>{/if}
</div>

{#if open}
	<div class="panel" role="dialog" aria-modal="true" aria-label="Scan a barcode">
		<!-- svelte-ignore a11y_media_has_caption -->
		<video bind:this={video} playsinline muted></video>
		<p class="panel-status">{status || 'Point the camera at a barcode'}</p>
		<button type="button" bind:this={doneButton} onclick={stopCamera}>Done</button>
	</div>
{/if}

<style>
	.scanner {
		margin-bottom: 0.75rem;
	}
	.scanner label {
		margin-bottom: 0.25rem;
	}
	.row {
		display: flex;
		gap: 0.5rem;
		align-items: stretch;
	}
	.row input {
		flex: 1;
		min-width: 0;
	}
	.status {
		margin: 0.25rem 0 0;
		min-height: 1.4em;
	}
	.panel {
		position: fixed;
		inset: 0;
		z-index: 100;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 1rem;
		padding: 1rem;
		background: #000;
		color: #fff;
	}
	.panel video {
		width: 100%;
		max-width: 40rem;
		max-height: 70vh;
		object-fit: cover;
		background: #111;
	}
	.panel-status {
		margin: 0;
		text-align: center;
	}
	.panel button {
		min-width: 8rem;
	}
</style>
