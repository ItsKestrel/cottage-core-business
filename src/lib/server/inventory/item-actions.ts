import { error, fail, type Cookies } from '@sveltejs/kit';
import { getDb } from '../db';
import { ValidationError } from '../../core/errors';
import { getSettings } from '../../core/settings';
import { num, parseOccurredAt, str } from '../../core/inventory/form';
import { getItem, type Item } from '../../core/inventory/items';
import type { MeasureInput } from '../../core/inventory/measure';
import { UNITS, UnitConversionError, densityFromCupGrams, toBase, type UnitId } from '../../units';
import { runExclusive } from '../../core/db/lock';

export { num, str };

export async function settingsOrDefault() {
	return (await getSettings(getDb())) ?? { currency: 'USD', timezone: 'UTC', costWindow: 3 };
}

export type Ctx = {
	request: Request;
	params: { id: string };
	locals: App.Locals;
	cookies: Cookies;
	url: URL;
};

/** Wraps an action: validation and unit errors become fail(400, { action, fields, values }). */
export function handler(
	action: string,
	fn: (
		ctx: Ctx,
		data: FormData,
		item: Item
	) => void | Record<string, unknown> | Promise<void | Record<string, unknown>>
) {
	return async (ctx: Ctx) => {
		const data = await ctx.request.formData();
		return runExclusive(async () => {
			const db = getDb();
			const item = await getItem(db, ctx.params.id);
			if (!item) error(404, 'Item not found');
			const values = Object.fromEntries(
				[...data.entries()].filter((e): e is [string, string] => typeof e[1] === 'string')
			);
			try {
				return (await fn(ctx, data, item)) ?? { action, ok: true };
			} catch (e) {
				if (e instanceof ValidationError) return fail(400, { action, fields: e.fields, values });
				if (e instanceof UnitConversionError)
					return fail(400, { action, fields: { unit: e.message }, values });
				throw e;
			}
		});
	};
}

export const parseUnit = (s: string): UnitId =>
	Object.hasOwn(UNITS, s) ? (s as UnitId) : ('' as UnitId);

/** Calendar date (yyyy-mm-dd) in the business time zone as local noon, or now when blank/today. */
export const occurredAtFrom = async (dateStr: string) =>
	parseOccurredAt(dateStr, (await settingsOrDefault()).timezone);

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
