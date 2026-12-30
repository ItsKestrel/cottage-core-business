import { ValidationError } from '../errors';
import { businessDate, localNoonUtc } from '../../dates';
import { clock } from '../action-scope';
import { cupGramsFromDensity, formatQty, fromBase, type Dimension } from '../../units';
import type { Item } from './items';

/** Form-parsing helpers shared by the inventory routes. */
export const str = (data: FormData, key: string) => {
	const v = data.get(key);
	return typeof v === 'string' ? v.trim() : '';
};
/**
 * Calendar date (yyyy-mm-dd) in the business time zone as local noon, or now when blank/today.
 * Dates after today are rejected unless `allowFuture`.
 */
export function parseOccurredAt(
	dateStr: string,
	timeZone: string,
	now = clock(),
	opts: { allowFuture?: boolean } = {}
): number {
	if (dateStr === '') return now;
	const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
	if (!m) throw new ValidationError({ occurredAt: 'Enter a valid date' });
	const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
	const check = new Date(Date.UTC(y, mo - 1, d));
	if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d)
		throw new ValidationError({ occurredAt: 'Enter a valid date' });
	const today = businessDate(new Date(now), timeZone);
	const cmp = y - today.year || mo - today.month || d - today.day;
	if (cmp > 0 && !opts.allowFuture)
		throw new ValidationError({ occurredAt: "Date can't be in the future" });
	if (cmp === 0) return now;
	return localNoonUtc(y, mo, d, timeZone);
}

/** Blank is null; anything unparsable is NaN so validation rejects it. */
export const num = (s: string) => (s === '' ? null : Number(s));

/** What the edit form shows for an item's measure and options. */
export const itemEditValues = (item: Item) => ({
	dimension: item.dimension as Dimension,
	displayUnit: item.displayUnit,
	gramsPerCup: item.gramsPerMl === null ? '' : formatQty(cupGramsFromDensity(item.gramsPerMl)),
	gramsPerEach: item.gramsPerEach === null ? '' : String(item.gramsPerEach),
	minimum:
		item.minimumBase === null ? '' : formatQty(fromBase(item.minimumBase, item.displayUnit, item)),
	costWindow: item.costWindow === null ? '' : String(item.costWindow),
	noCost: item.noCost,
	untracked: item.untracked
});
