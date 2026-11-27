import { formatMoney } from '../../money';
import { lotAmountText } from '../../lot-amount';
import type { SessionDetail } from './make';

const LOCALE = 'en-US';

/** One row on the history page. Packs (Task 12) join this list with their own `type`. */
export type HistoryRow = {
	type: 'session';
	id: string;
	href: string;
	recipeName: string;
	stageText: string;
	storedText: string;
	costText: string;
	costIncomplete: boolean;
	date: string;
	voided: boolean;
	children: HistoryRow[];
};

export function sessionRow(s: SessionDetail, currency: string, timezone: string): HistoryRow {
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
		date: new Intl.DateTimeFormat(LOCALE, {
			timeZone: timezone,
			month: 'short',
			day: 'numeric',
			year: 'numeric'
		}).format(new Date(s.occurredAt)),
		voided: s.voided,
		children: s.children.map((c) => sessionRow(c, currency, timezone))
	};
}
