import { formatMoney } from '../../money';
import type { KitStatus, KitSummary } from './prep';

export const STATUS_TEXT: Record<KitStatus, string> = {
	waiting: 'Waiting',
	used: 'Used',
	returned: 'Returned',
	tossed: 'Tossed'
};

export const batchesText = (n: number) => `${n} ${n === 1 ? 'batch' : 'batches'}`;

export const weekdayText = (ms: number, timeZone: string) =>
	new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone }).format(new Date(ms));

/** "Wed, Nov 25" in the business time zone. */
export function dayText(ms: number, timeZone: string) {
	return new Intl.DateTimeFormat('en-US', {
		timeZone,
		weekday: 'short',
		month: 'short',
		day: 'numeric'
	}).format(new Date(ms));
}

export function kitRow(k: KitSummary, timeZone: string, currency: string) {
	return {
		id: k.id,
		recipeId: k.recipeId,
		recipeName: k.recipeName,
		batchesText: batchesText(k.batches),
		dateText: dayText(k.occurredAt, timeZone),
		costText: formatMoney(Math.round(k.costCents), currency, 'en-US'),
		costIncomplete: k.costIncomplete,
		status: k.status,
		statusText: STATUS_TEXT[k.status]
	};
}
