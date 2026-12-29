<!-- The button beside a photo's file field, where the device has its own photo picker. -->
<script lang="ts">
	import { choosePhoto } from '../choose-photo';
	import { platform } from '../impl/platform';

	let { input }: { input: HTMLInputElement | undefined } = $props();

	let failed = $state(false);

	async function choose() {
		failed = false;
		try {
			if (input) await choosePhoto(input);
		} catch {
			failed = true;
		}
	}
</script>

{#if platform.pickPhoto}
	<button type="button" onclick={choose}>Choose photo</button>
	{#if failed}<p role="alert">Couldn't get the photo</p>{/if}
{/if}
