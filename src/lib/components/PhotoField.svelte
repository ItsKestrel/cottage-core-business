<script lang="ts">
	import AppImage from './AppImage.svelte';
	import PickPhoto from './PickPhoto.svelte';
	import { platform } from '../impl/platform';
	import { enhance } from '../backend/enhance';
	import { MAX_PHOTO_BYTES, downscaleImage } from '../image';

	let { src, alt, error }: { src: string | null; alt: string; error?: string | null } = $props();

	let clientError = $state<string | null>(null);
	let saving = $state(false);
	let input = $state<HTMLInputElement>();
	/** The chosen file's name, which a hidden file field can't show. */
	let chosenName = $state('');
	let version = $state(0);
</script>

<section aria-labelledby="photo-h">
	<h2 id="photo-h">Photo</h2>
	{#if src}
		<AppImage class="photo" {src} {alt} {version} />
	{/if}
	<form
		method="post"
		action="?/photo"
		enctype="multipart/form-data"
		use:enhance={async ({ formData, cancel }) => {
			clientError = null;
			const file = formData.get('photo');
			if (file instanceof File && file.size > 0) {
				const photo = await downscaleImage(file);
				if (photo.size > MAX_PHOTO_BYTES) {
					clientError = 'Photo must be 10 MB or less';
					cancel();
					return;
				}
				formData.set('photo', photo);
			}
			saving = true;
			return async ({ update, result }) => {
				await update({ reset: false });
				saving = false;
				if (result.type === 'success') version += 1;
			};
		}}
	>
		<label>
			Photo <small>(optional)</small>
			<input
				name="photo"
				type="file"
				accept="image/*"
				hidden={!!platform.pickPhoto}
				bind:this={input}
				onchange={() => (chosenName = platform.pickPhoto ? (input?.files?.[0]?.name ?? '') : '')}
			/>
		</label>
		<PickPhoto {input} />
		{#if chosenName}<small>{chosenName}</small>{/if}
		{#if clientError ?? error}<p role="alert">{clientError ?? error}</p>{/if}
		<button type="submit" disabled={saving}>{src ? 'Replace photo' : 'Save photo'}</button>
	</form>
	{#if src}
		<form method="post" action="?/removePhoto" use:enhance>
			<button type="submit" class="alt">Remove photo</button>
		</form>
	{/if}
</section>

<style>
	section :global(.photo) {
		display: block;
		max-width: 100%;
		max-height: 20rem;
		border-radius: 6px;
		margin-bottom: 0.75rem;
	}
	input[type='file'] {
		min-height: 44px;
	}
	form {
		margin-bottom: 0.5rem;
	}
	.alt {
		background: var(--accent-soft);
		color: var(--text);
	}
</style>
