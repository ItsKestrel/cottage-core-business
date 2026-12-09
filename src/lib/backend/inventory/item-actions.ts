import { error, fail, type ActionFailure } from '@sveltejs/kit';
import type { CoreDb } from '../../core/db/types';
import { ValidationError } from '../../core/errors';
import { getSettings } from '../../core/settings';
import { num, parseOccurredAt, str } from '../../core/inventory/form';
import { getItem, type Item } from '../../core/inventory/items';
import type { MeasureInput } from '../../core/inventory/measure';
import { UNITS, UnitConversionError, densityFromCupGrams, toBase, type UnitId } from '../../units';
import type { BackendEvent } from '../types';

export { num, str };

export async function settingsOrDefault(db: CoreDb) {
	return (await getSettings(db)) ?? { currency: 'USD', timezone: 'UTC', costWindow: 3 };
}

/** What an item action's failure carries: which action, the fields' messages, what was typed. */
export type ItemActionFailure<N extends string> = {
	action: N;
	fields: Record<string, string>;
	values: Record<string, string>;
};

/**
 * Wraps an item page's action: the item (from the route's `id`) is loaded first, and validation and
 * unit errors become fail(400, { action, fields, values }). A returned object is the action's result.
 */
export function itemHandler<N extends string, R extends void | Record<string, unknown>>(
	action: N,
	fn: (e: BackendEvent & { formData: FormData }, data: FormData, item: Item) => R | Promise<R>
): (
	e: BackendEvent & { formData: FormData }
) => Promise<Exclude<R, void> | { action: N; ok: true } | ActionFailure<ItemActionFailure<N>>> {
	return async (e) => {
		const data = e.formData;
		const item = await getItem(e.db, e.params.id);
		if (!item) error(404, 'Item not found');
		const values = Object.fromEntries(
			[...data.entries()].filter((x): x is [string, string] => typeof x[1] === 'string')
		);
		try {
			return ((await fn(e, data, item)) ?? { action, ok: true as const }) as
				Exclude<R, void> | { action: N; ok: true };
		} catch (err) {
			if (err instanceof ValidationError) return fail(400, { action, fields: err.fields, values });
			if (err instanceof UnitConversionError)
				return fail(400, { action, fields: { unit: err.message }, values });
			throw err;
		}
	};
}

export const parseUnit = (s: string): UnitId =>
	Object.hasOwn(UNITS, s) ? (s as UnitId) : ('' as UnitId);

/** Calendar date (yyyy-mm-dd) in the business time zone as local noon, or now when blank/today. */
export const occurredAtFrom = async (db: CoreDb, dateStr: string) =>
	parseOccurredAt(dateStr, (await settingsOrDefault(db)).timezone);

/** Cents per base unit from a price typed per `unit`; not rounded. */
export function centsPerBase(costText: string, unit: UnitId, item: Item, field = 'cost'): number {
	const cost = num(costText);
	if (cost === null || !(Number.isFinite(cost) && cost >= 0))
		throw new ValidationError({ [field]: 'Cost must be 0 or more' });
	return (cost * 100) / toBase(1, unit, item);
}

/** The switch a measure form asks for: the dimension and the weights typed with it. */
export function measureInput(data: FormData): MeasureInput {
	const gramsPerCup = num(str(data, 'gramsPerCup'));
	return {
		dimension: str(data, 'dimension') as MeasureInput['dimension'],
		gramsPerMl:
			gramsPerCup !== null && Number.isFinite(gramsPerCup) && gramsPerCup > 0
				? densityFromCupGrams(gramsPerCup)
				: null,
		gramsPerEach: num(str(data, 'gramsPerEach'))
	};
}
