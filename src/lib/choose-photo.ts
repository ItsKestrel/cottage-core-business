import { platform } from './impl/platform';

/**
 * Chooses a photo for a file field with the device's own picker, or the field's when it has none.
 * The field ends up as if the person had used it: the same file, and a change event.
 */
export async function choosePhoto(input: HTMLInputElement): Promise<void> {
	if (!platform.pickPhoto) return input.click();
	const file = await platform.pickPhoto();
	if (!file) return;
	const chosen = new DataTransfer();
	chosen.items.add(file);
	input.files = chosen.files;
	input.dispatchEvent(new Event('change', { bubbles: true }));
}
