import { formatMoney } from '../../money';
import { lotAmountText } from '../../lot-amount';
import type { SessionDetail } from './make';
import type { PackDetail } from '../products/packing';
import { creatorName } from '../users';

const LOCALE = 'en-US';

type RowBase = {
	id: string;
	href: string;
	costText: string;
	costIncomplete: boolean;
	date: string;
	voided: boolean;
	/** When it happened, for ordering sessions and packs together. */
	at: number;
	/** Who recorded it; null when unknown. */
	byName: string | null;
};

/** One row on the history page: a make session (with the sessions made inside it) or a pack. */
export type HistoryRow =
	| (RowBase & {
			type: 'session';
			recipeName: string;
			stageText: string;
			storedText: string;
			children: HistoryRow[];
	  })
	| (RowBase & {
			type: 'pack';
			productName: string;
			/** "Packed 2 - Fresh". */
			packedText: string;
	  });

const dateText = (ms: number, timezone: string) =>
	new Intl.DateTimeFormat(LOCALE, {
		timeZone: timezone,
		month: 'short',
		day: 'numeric',
		year: 'numeric'
	}).format(new Date(ms));

export function sessionRow(
	s: SessionDetail,
	currency: string,
	timezone: string,
	names: Map<string, string> = new Map()
): HistoryRow {
	return {
		type: 'session',
		id: s.id,
		href: `/sessions/${s.id}`,
		recipeName: s.recipeName,
		stageText: s.stopStageName ?? 'Finished',
		storedText: s.lots.length
			? s.lots.map((l) => lotAmountText(l.madeBase, l.unitLabel)).join(', ')
			: 'Nothing stored',
		costText: formatMoney(Math.round(s.costCents), currency, LOCALE),
		costIncomplete: s.costIncomplete,
		date: dateText(s.occurredAt, timezone),
		voided: s.voided,
		at: s.occurredAt,
		byName: creatorName(names, s.createdBy),
		children: s.children.map((c) => sessionRow(c, currency, timezone, names))
	};
}

export function packRow(p: PackDetail, currency: string, timezone: string): HistoryRow {
	return {
		type: 'pack',
		id: p.id,
		href: `/sessions/pack/${p.id}`,
		productName: p.productName,
		packedText: `Packed ${p.packs} - ${p.location === 'frozen' ? 'Frozen' : 'Fresh'}`,
		costText: formatMoney(Math.round(p.costCents), currency, LOCALE),
		costIncomplete: p.costIncomplete,
		date: dateText(p.occurredAt, timezone),
		voided: p.voided,
		at: p.occurredAt,
		byName: null
	};
}

/** Sessions and packs together, newest first. */
export const byNewest = (rows: HistoryRow[]) => [...rows].sort((a, b) => b.at - a.at);
