import { fail, type Actions, type ActionFailure } from '@sveltejs/kit';
import { getDb, type AppDb } from './db';
import { ValidationError } from './errors';
import { recomputeAll } from './inventory/ledger';
import { getSettings, updateSettings, type Settings } from './settings';
import { percentToBps } from '../tax-rate';

export type CardId = 'business' | 'tax' | 'cost' | 'locks' | 'barcodes';

export const CARD_FIELDS: Record<CardId, (keyof Settings)[]> = {
	business: ['businessName', 'currency', 'timezone'],
	tax: ['taxMode', 'taxRateBps'],
	cost: ['costWindow', 'marginWarningPercent'],
	locks: ['autoLockMinutes', 'bakingLockMinutes'],
	barcodes: ['barcodeLookup']
};

const TAX_MODES = ['off', 'added', 'included'] as const;

const str = (data: FormData, key: string) => {
	const v = data.get(key);
	return typeof v === 'string' ? v : '';
};

const num = (data: FormData, key: string) => {
	const v = str(data, key).trim();
	return v === '' ? NaN : Number(v);
};

type CardFail = ActionFailure<{
	card: CardId;
	fields: Record<string, string>;
	values: Partial<Settings>;
}>;

/** Reads `?edit=` and returns it only when it names one of the page's own cards. */
export function pickEdit(url: URL, cards: CardId[]): CardId | null {
	const e = url.searchParams.get('edit');
	return cards.find((c) => c === e) ?? null;
}

function parseCard(card: CardId, data: FormData): Partial<Settings> {
	switch (card) {
		case 'business':
			return {
				businessName: str(data, 'businessName'),
				currency: str(data, 'currency').trim().toUpperCase(),
				timezone: str(data, 'timezone')
			};
		case 'tax': {
			const taxMode = TAX_MODES.find((m) => m === str(data, 'taxMode'));
			if (taxMode === undefined)
				throw new ValidationError({ taxMode: 'Tax mode must be off, added or included' });
			// Off keeps the stored rate, so turning tax back on remembers it.
			if (taxMode === 'off') return { taxMode };
			const pct = str(data, 'taxRatePercent').trim();
			return { taxMode, taxRateBps: pct === '' ? 0 : (percentToBps(pct) ?? NaN) };
		}
		case 'cost':
			return {
				costWindow: num(data, 'costWindow'),
				marginWarningPercent: num(data, 'marginWarningPercent')
			};
		case 'locks':
			return {
				autoLockMinutes: num(data, 'autoLockMinutes'),
				bakingLockMinutes: num(data, 'bakingLockMinutes')
			};
		case 'barcodes':
			return { barcodeLookup: data.get('barcodeLookup') === 'on' };
	}
}

export function saveSettingsCard(
	db: AppDb,
	card: CardId,
	data: FormData
): CardFail | { card: CardId; saved: true } {
	let values: Partial<Settings> = {};
	try {
		values = parseCard(card, data);
		// One transaction, so a failed recompute leaves the old setting in place.
		db.transaction((tx) => {
			const t = tx as unknown as AppDb;
			const before = getSettings(t)?.costWindow;
			const after = updateSettings(t, values).costWindow;
			if (before !== after) recomputeAll(t);
		});
	} catch (e) {
		if (e instanceof ValidationError) return fail(400, { card, fields: e.fields, values });
		throw e;
	}
	return { card, saved: true };
}

export function cardActions(...cards: CardId[]): Actions {
	return Object.fromEntries(
		cards.map((card) => [
			card,
			async ({ request }: { request: Request }) =>
				saveSettingsCard(getDb(), card, await request.formData())
		])
	);
}
