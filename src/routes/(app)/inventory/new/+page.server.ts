import { fail, redirect } from '@sveltejs/kit';
import { getDb } from '../../../../lib/server/db';
import type { AppDb } from '../../../../lib/server/db';
import { ValidationError } from '../../../../lib/server/errors';
import {
	createItem,
	listCategories,
	type ItemInput,
	type ItemKind
} from '../../../../lib/server/inventory/items';
import { recordOpening } from '../../../../lib/server/inventory/ledger';
import {
	UnitConversionError,
	densityFromCupGrams,
	toBase,
	type Dimension,
	type UnitId
} from '../../../../lib/units';
import type { Actions, PageServerLoad } from './$types';

const str = (data: FormData, key: string) => {
	const v = data.get(key);
	return typeof v === 'string' ? v.trim() : '';
};
/** Blank is null; anything unparsable is NaN so validation rejects it. */
const num = (s: string) => (s === '' ? null : Number(s));

export const load: PageServerLoad = () => ({ categories: listCategories(getDb()) });

export const actions: Actions = {
	default: async ({ request, locals }) => {
		const data = await request.formData();
		const values = {
			name: str(data, 'name'),
			kind: str(data, 'kind') || 'ingredient',
			category: str(data, 'category'),
			dimension: str(data, 'dimension') || 'mass',
			displayUnit: str(data, 'displayUnit'),
			gramsPerCup: str(data, 'gramsPerCup'),
			gramsPerEach: str(data, 'gramsPerEach'),
			minimum: str(data, 'minimum'),
			onHand: str(data, 'onHand'),
			cost: str(data, 'cost')
		};
		const fields: Record<string, string> = {};
		const onHand = num(values.onHand);
		const cost = num(values.cost);
		if (onHand !== null && !(Number.isFinite(onHand) && onHand > 0))
			fields.onHand = 'On hand must be greater than 0';
		if (cost !== null && !(Number.isFinite(cost) && cost >= 0))
			fields.cost = 'Cost must be 0 or more';
		if (onHand !== null && cost === null && !fields.cost) fields.cost = 'Add the cost too';
		if (cost !== null && onHand === null && !fields.onHand)
			fields.onHand = 'Add how much you have too';
		const gramsPerCup = num(values.gramsPerCup);
		if (gramsPerCup !== null && !(Number.isFinite(gramsPerCup) && gramsPerCup > 0))
			fields.gramsPerCup = 'Must be greater than 0';

		const input: ItemInput = {
			name: values.name,
			kind: values.kind as ItemKind,
			category: values.category || null,
			dimension: values.dimension as Dimension,
			displayUnit: values.displayUnit as UnitId,
			gramsPerMl:
				gramsPerCup !== null && Number.isFinite(gramsPerCup) && gramsPerCup > 0
					? densityFromCupGrams(gramsPerCup)
					: null,
			gramsPerEach: num(values.gramsPerEach),
			minimum: num(values.minimum)
		};
		const db = getDb();
		try {
			const id = db.transaction((tx) => {
				const t = tx as unknown as AppDb;
				let item;
				try {
					item = createItem(t, input);
				} catch (e) {
					if (e instanceof ValidationError) throw new ValidationError({ ...e.fields, ...fields });
					throw e;
				}
				if (Object.keys(fields).length) throw new ValidationError(fields);
				if (onHand !== null && cost !== null) {
					let perBase: number;
					try {
						perBase = Math.round(cost * 100) / toBase(1, item.displayUnit, item);
					} catch (e) {
						if (!(e instanceof UnitConversionError)) throw e;
						throw new ValidationError({ displayUnit: e.message });
					}
					recordOpening(t, {
						itemId: item.id,
						qtyBase: toBase(onHand, item.displayUnit, item),
						unitCostCents: perBase,
						occurredAt: Date.now(),
						userId: locals.user?.id ?? null
					});
				}
				return item.id;
			});
			redirect(303, `/inventory/${id}`);
		} catch (e) {
			if (e instanceof ValidationError) return fail(400, { fields: e.fields, values });
			throw e;
		}
	}
};
