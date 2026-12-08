import type { AppDb } from '../db';
import { moneyInput, parseMoney } from '../../money';
import { getSettings } from '../settings';
import { creatorName, creatorNames } from '../users';
import { tillFigures } from './till';

export type TillView = {
	lines: { label: string; text: string }[];
	note: string | null;
	startInput: string;
	countedInput: string;
	changedText: string | null;
};

/** The till as the event's page and the booth report show it. Unknown amounts read "—". */
export function tillView(
	db: AppDb,
	eventId: string | null,
	day: string,
	money: (cents: number) => string
): TillView {
	const f = tillFigures(db, eventId, day);
	const maybe = (c: number | null) => (c === null ? '—' : money(c));
	const lines = [
		{ label: 'Started with', text: maybe(f.startCents) },
		{ label: '+ Cash sales', text: money(f.cashSalesCents) },
		{ label: 'Expected', text: maybe(f.expectedCents) },
		{ label: 'Counted', text: maybe(f.countedCents) }
	];
	const d = f.overShortCents;
	if (d !== null) {
		if (d < 0) lines.push({ label: 'Short', text: `−${money(-d)}` });
		else if (d > 0) lines.push({ label: 'Over', text: `+${money(d)}` });
		else lines.push({ label: 'Even', text: money(0) });
	}
	let changedText: string | null = null;
	const who = creatorName(creatorNames(db).names, f.updatedBy);
	if (who && f.updatedAt !== null) {
		const at = new Intl.DateTimeFormat('en-US', {
			timeZone: getSettings(db)?.timezone ?? 'UTC',
			month: 'short',
			day: 'numeric',
			hour: 'numeric',
			minute: '2-digit'
		}).format(new Date(f.updatedAt));
		changedText = `Changed by ${who} · ${at}`;
	}
	return {
		lines,
		note: f.startCents === null ? 'Starting cash not entered' : null,
		startInput: f.startCents === null ? '' : moneyInput(f.startCents),
		countedInput: f.countedCents === null ? '' : moneyInput(f.countedCents),
		changedText
	};
}

/** The correction form's two amounts; a blank field clears it. Null when either isn't money. */
export function tillAmounts(
	data: FormData
): { startCents: number | null; countedCents: number | null } | null {
	const read = (name: string): number | null | undefined => {
		try {
			return parseMoney(String(data.get(name) ?? ''));
		} catch {
			return undefined;
		}
	};
	const startCents = read('start');
	const countedCents = read('counted');
	if (startCents === undefined || countedCents === undefined) return null;
	return { startCents, countedCents };
}
