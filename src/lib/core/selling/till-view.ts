import type { CoreDb } from '../db/types';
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
export async function tillView(
	db: CoreDb,
	eventId: string | null,
	day: string,
	money: (cents: number) => string
): Promise<TillView> {
	const f = await tillFigures(db, eventId, day);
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
	const who = creatorName((await creatorNames(db)).names, f.updatedBy);
	if (who && f.updatedAt !== null) {
		const at = new Intl.DateTimeFormat('en-US', {
			timeZone: (await getSettings(db))?.timezone ?? 'UTC',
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

/**
 * The correction form's amounts that changed from what the form was drawn with (`startWas`,
 * `countedWas`); a blank field clears. Null when a field isn't money.
 */
export function tillAmounts(
	data: FormData
): { startCents?: number | null; countedCents?: number | null } | null {
	const read = (name: string): number | null | undefined => {
		try {
			return parseMoney(String(data.get(name) ?? ''));
		} catch {
			return undefined;
		}
	};
	const out: { startCents?: number | null; countedCents?: number | null } = {};
	for (const [field, key] of [
		['start', 'startCents'],
		['counted', 'countedCents']
	] as const) {
		const now = read(field);
		if (now === undefined) return null;
		// A form without the drawn value (no script, an old page) writes what it sends.
		const was = data.has(`${field}Was`) ? read(`${field}Was`) : undefined;
		if (was === undefined || was !== now) out[key] = now;
	}
	return out;
}
