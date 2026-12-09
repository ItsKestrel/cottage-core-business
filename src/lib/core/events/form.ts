import { moneyInput, parseMoney } from '../../money';
import { bpsToPercent, percentToBps } from '../../tax-rate';
import type { EventInput, EventRow } from './events';

const str = (data: FormData, key: string) => {
	const v = data.get(key);
	return typeof v === 'string' ? v.trim() : '';
};

/** What the form posts, as an EventInput. Unusable numbers become -1 so validation names them. */
export function eventInputFrom(data: FormData): EventInput {
	const pct = str(data, 'taxRatePercent');
	let fee: number | null = null;
	try {
		fee = parseMoney(str(data, 'boothFee'));
	} catch {
		fee = -1;
	}
	return {
		name: str(data, 'name'),
		date: str(data, 'date'),
		startTime: str(data, 'startTime') || null,
		endTime: str(data, 'endTime') || null,
		location: str(data, 'location') || null,
		boothFeeCents: fee,
		taxRateBps: pct === '' ? null : (percentToBps(pct) ?? -1),
		notes: str(data, 'notes')
	};
}

/** The text a form shows for an event (or for what was just posted). */
export function formValues(data: FormData) {
	return {
		name: str(data, 'name'),
		date: str(data, 'date'),
		startTime: str(data, 'startTime'),
		endTime: str(data, 'endTime'),
		location: str(data, 'location'),
		boothFee: str(data, 'boothFee'),
		taxRatePercent: str(data, 'taxRatePercent'),
		notes: str(data, 'notes')
	};
}

export function rowValues(e: EventRow) {
	return {
		name: e.name,
		date: e.date,
		startTime: e.startTime ?? '',
		endTime: e.endTime ?? '',
		location: e.location ?? '',
		boothFee: e.boothFeeCents === null ? '' : moneyInput(e.boothFeeCents),
		taxRatePercent: e.taxRateBps === null ? '' : bpsToPercent(e.taxRateBps),
		notes: e.notes ?? ''
	};
}

export type EventFormValues = ReturnType<typeof rowValues>;
