import { fail, redirect } from '@sveltejs/kit';
import { getDb } from '../../../../lib/server/db';
import { applyImport, previewImport, MAX_CSV_BYTES } from '../../../../lib/core/inventory/csv';
import { str } from '../../../../lib/core/inventory/form';
import { ValidationError } from '../../../../lib/core/errors';
import { getSettings } from '../../../../lib/core/settings';
import { formatUnitPrice } from '../../../../lib/money';
import { UNITS, formatQty } from '../../../../lib/units';
import type { Actions } from './$types';
import { runExclusive } from '../../../../lib/core/db/lock';

const SIZE_ERROR = 'File is too large (256 KB maximum)';
const EMPTY_ERROR = 'Choose a CSV file or paste its contents';

/** UTF-8 when the bytes are valid UTF-8; otherwise Windows-1252, which Excel on Windows often saves. */
function decodeCsv(bytes: Uint8Array): string {
	try {
		return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
	} catch {
		return new TextDecoder('windows-1252').decode(bytes);
	}
}

/** CSV text from the uploaded file, or the pasted text when no file was chosen. */
async function readCsv(data: FormData): Promise<{ csv: string; error?: string }> {
	const file = data.get('file');
	let csv = '';
	if (file instanceof File && file.size > 0) {
		if (file.size > MAX_CSV_BYTES) return { csv: '', error: SIZE_ERROR };
		csv = decodeCsv(new Uint8Array(await file.arrayBuffer()));
	} else {
		const pasted = data.get('csv');
		csv = typeof pasted === 'string' ? pasted : '';
	}
	if (csv.trim() === '') return { csv: '', error: EMPTY_ERROR };
	if (new TextEncoder().encode(csv).length > MAX_CSV_BYTES) return { csv: '', error: SIZE_ERROR };
	return { csv };
}

export const actions: Actions = {
	preview: async ({ request }) => {
		const form = await request.formData();
		return runExclusive(async () => {
			const { csv, error } = await readCsv(form);
			if (error) return fail(400, { action: 'preview', fields: { file: error } });
			const { lines, headerError } = await previewImport(getDb(), csv);
			const totals = {
				new: lines.filter((l) => l.status === 'new').length,
				update: lines.filter((l) => l.status === 'update').length,
				error: lines.filter((l) => l.status === 'error').length
			};
			const currency = (await getSettings(getDb()))?.currency ?? 'USD';
			const rows = lines.map((l) => ({
				...l,
				packageText:
					l.packageSize !== null && l.unit
						? `${formatQty(l.packageSize)} ${UNITS[l.unit].label}`
						: '',
				costText: l.costCents === null ? '' : formatUnitPrice(l.costCents, currency),
				onHandText: l.onHand === null ? '' : formatQty(l.onHand),
				minimumText: l.minimum === null ? '' : formatQty(l.minimum)
			}));
			return { action: 'preview', csv, lines: rows, headerError, totals };
		});
	},

	confirm: async ({ request, locals }) => {
		const data = await request.formData();
		return runExclusive(async () => {
			const raw = data.get('csv');
			const csv = typeof raw === 'string' ? raw : '';
			if (csv.trim() === '') return fail(400, { action: 'preview', fields: { file: EMPTY_ERROR } });
			if (new TextEncoder().encode(csv).length > MAX_CSV_BYTES)
				return fail(400, { action: 'preview', fields: { file: SIZE_ERROR } });
			let result;
			try {
				result = await applyImport(getDb(), csv, locals.user?.id ?? null, Date.now());
			} catch (e) {
				if (!(e instanceof ValidationError)) throw e;
				return fail(400, { action: 'confirm', message: Object.values(e.fields).join('; ') });
			}
			redirect(303, `/inventory?imported=${result.created},${result.updated}`);
		});
	}
};
