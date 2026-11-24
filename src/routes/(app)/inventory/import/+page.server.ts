import { fail, redirect } from '@sveltejs/kit';
import { getDb } from '../../../../lib/server/db';
import { applyImport, previewImport, MAX_CSV_BYTES } from '../../../../lib/server/inventory/csv';
import { str } from '../../../../lib/server/inventory/form';
import type { Actions } from './$types';

/** CSV text from the uploaded file, or the pasted text when no file was chosen. */
async function readCsv(data: FormData): Promise<{ csv: string; error?: string }> {
	const file = data.get('file');
	let csv = '';
	if (file instanceof File && file.size > 0) {
		if (file.size > MAX_CSV_BYTES) return { csv: '', error: 'File is too large (1 MB maximum)' };
		csv = await file.text();
	} else {
		const pasted = data.get('csv');
		csv = typeof pasted === 'string' ? pasted : '';
	}
	if (csv.trim() === '') return { csv: '', error: 'Choose a CSV file or paste its contents' };
	if (new TextEncoder().encode(csv).length > MAX_CSV_BYTES)
		return { csv: '', error: 'File is too large (1 MB maximum)' };
	return { csv };
}

export const actions: Actions = {
	preview: async ({ request }) => {
		const { csv, error } = await readCsv(await request.formData());
		if (error) return fail(400, { action: 'preview', fields: { file: error } });
		const { lines, headerError } = previewImport(getDb(), csv);
		const totals = {
			new: lines.filter((l) => l.status === 'new').length,
			update: lines.filter((l) => l.status === 'update').length,
			error: lines.filter((l) => l.status === 'error').length
		};
		return { action: 'preview', csv, lines, headerError, totals };
	},

	confirm: async ({ request, locals }) => {
		const data = await request.formData();
		const csv = str(data, 'csv') === '' ? '' : (data.get('csv') as string);
		if (csv.trim() === '' || new TextEncoder().encode(csv).length > MAX_CSV_BYTES)
			return fail(400, {
				action: 'preview',
				fields: { file: 'Choose a CSV file or paste its contents' }
			});
		const { created, updated } = applyImport(getDb(), csv, locals.user?.id ?? null, Date.now());
		redirect(303, `/inventory?imported=${created},${updated}`);
	}
};
