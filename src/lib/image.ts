// Browser only: uses createImageBitmap and canvas. Do not import from server code.

/** The largest photo the server accepts (MAX_RECEIPT_BYTES in server/expenses/receipts.ts). */
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;

/** Shrinks a photo to at most `maxEdge` px on its longest side as a JPEG. Falls back to the original on any error. */
export async function downscaleImage(file: File, maxEdge = 2000, quality = 0.85): Promise<File> {
	try {
		const bitmap = await createImageBitmap(file);
		let canvas: HTMLCanvasElement;
		try {
			const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
			canvas = document.createElement('canvas');
			canvas.width = Math.max(1, Math.round(bitmap.width * scale));
			canvas.height = Math.max(1, Math.round(bitmap.height * scale));
			const ctx = canvas.getContext('2d');
			if (!ctx) return file;
			// JPEG has no transparency: paint white first so a transparent PNG doesn't turn black.
			ctx.fillStyle = '#fff';
			ctx.fillRect(0, 0, canvas.width, canvas.height);
			ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
		} finally {
			bitmap.close();
		}
		const blob = await new Promise<Blob | null>((resolve) =>
			canvas.toBlob(resolve, 'image/jpeg', quality)
		);
		if (!blob) return file;
		return new File([blob], 'receipt.jpg', { type: 'image/jpeg' });
	} catch {
		return file;
	}
}
