<script lang="ts">
	import PickPhoto from '../../../../lib/components/PickPhoto.svelte';
	import Sheet from '../../../../lib/components/Sheet.svelte';
	import { choosePhoto } from '../../../../lib/choose-photo';
	import { platform } from '../../../../lib/impl/platform';

	let { error = null }: { error?: string | null } = $props();

	let input = $state<HTMLInputElement>();
	let preview = $state<string | null>(null);
	let full = $state(false);
	let failed = $state(false);

	function chose() {
		if (preview) URL.revokeObjectURL(preview);
		const file = input?.files?.[0];
		preview = file ? URL.createObjectURL(file) : null;
	}

	async function replace() {
		failed = false;
		try {
			if (input) await choosePhoto(input);
		} catch {
			failed = true;
		}
	}

	/** Clears the file input itself, so no photo is sent. */
	function remove() {
		if (input) input.value = '';
		chose();
		full = false;
	}
</script>

<section class="receipt" aria-label="Receipt">
	{#if preview}
		<button type="button" class="thumb" onclick={() => (full = true)}>
			<img src={preview} alt="Receipt preview" />
		</button>
		<div class="actions">
			<button type="button" class="alt" onclick={replace}>Replace</button>
			<button type="button" class="alt" onclick={remove}>Remove</button>
		</div>
	{/if}
	<label class="pick" class:picked={!!preview}>
		Receipt photo <small>(optional)</small>
		<input
			name="receipt"
			type="file"
			accept="image/*"
			hidden={!!platform.pickPhoto}
			bind:this={input}
			onchange={chose}
		/>
	</label>
	{#if !preview}<PickPhoto {input} />{/if}
	{#if failed}<p role="alert">Couldn't get the photo</p>{/if}
	{#if error}<p role="alert">{error}</p>{/if}
</section>

<Sheet title="Receipt" open={full} onclose={() => (full = false)} autofocus={false}>
	{#if preview}<img class="big" src={preview} alt="Receipt, full size" />{/if}
	<button type="button" class="alt close" onclick={() => (full = false)}>Close</button>
</Sheet>

<style>
	.receipt {
		margin: 0.75rem 0;
	}
	.thumb {
		display: block;
		padding: 0;
		border: 1px solid var(--border);
		background: var(--surface-alt);
		min-height: 44px;
		max-width: 100%;
	}
	.thumb img {
		display: block;
		max-width: 100%;
		max-height: 14rem;
		margin: 0 auto;
	}
	.actions {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 0.5rem;
		margin: 0.5rem 0;
	}
	.alt {
		background: var(--accent-soft);
		color: var(--text);
	}
	small {
		color: var(--text-dim);
	}
	input[type='file'] {
		width: 100%;
		min-height: 44px;
		padding: 0.5rem 0;
		border: 0;
	}
	input[type='file']::file-selector-button {
		min-height: 44px;
		margin-right: 0.75rem;
		padding: 0 1rem;
		border: 1px solid var(--border);
		border-radius: 6px;
		background: var(--surface-alt);
		color: var(--text);
		font: inherit;
	}
	/* Once a photo is chosen the Replace and Remove buttons drive the (still present) input. */
	.picked {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}
	.big {
		display: block;
		max-width: 100%;
		margin: 0 auto 0.75rem;
	}
	.close {
		width: 100%;
	}
</style>
