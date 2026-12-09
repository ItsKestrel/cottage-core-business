import { fail, type ActionFailure } from '@sveltejs/kit';
import { ValidationError } from '../core/errors';
import { recomputeAll } from '../core/inventory/ledger';
import type { CoreDb } from '../core/db/types';
import { getSettings, updateSettings, type Settings } from '../core/settings';
import type { CardId } from '../core/settings-form';
import { percentToBps } from '../tax-rate';
import { withTransaction } from '../core/db/transaction';
import type { BackendActions } from './types';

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

export function parseCard(card: CardId, data: FormData): Partial<Settings> {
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

export async function saveSettingsCard(
	db: CoreDb,
	card: CardId,
	data: FormData
): Promise<CardFail | { card: CardId; saved: true }> {
	let values: Partial<Settings> = {};
	try {
		values = parseCard(card, data);
		// One transaction, so a failed recompute leaves the old setting in place.
		await withTransaction(db, async (t) => {
			const before = (await getSettings(t))?.costWindow;
			const after = (await updateSettings(t, values)).costWindow;
			if (before !== after) await recomputeAll(t);
		});
	} catch (e) {
		if (e instanceof ValidationError) return fail(400, { card, fields: e.fields, values });
		throw e;
	}
	return { card, saved: true };
}

type CardAction = (e: { db: CoreDb; formData: FormData }) => ReturnType<typeof saveSettingsCard>;

/** One action per card, each saving that card's fields from the form. */
export function cardActions<C extends CardId>(...cards: C[]) {
	const actions = Object.fromEntries(
		cards.map(
			(card) =>
				[
					card,
					(({ db, formData }) => saveSettingsCard(db, card, formData)) satisfies CardAction
				] as const
		)
	) as Record<C, CardAction>;
	return actions satisfies BackendActions;
}
