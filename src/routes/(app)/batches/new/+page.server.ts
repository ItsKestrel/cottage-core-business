import { fail, redirect } from '@sveltejs/kit';
import { getDb } from '../../../../lib/server/db';
import { ValidationError } from '../../../../lib/server/errors';
import { parseOccurredAt } from '../../../../lib/server/inventory/form';
import { lastMultiplier, recordBatch } from '../../../../lib/server/kitchen/batches';
import { waitingKitsFor } from '../../../../lib/server/kitchen/prep';
import { batchesText, weekdayText } from '../../../../lib/server/kitchen/present';
import { listRecipes } from '../../../../lib/server/recipes/recipes';
import { getSettings } from '../../../../lib/server/settings';
import { businessDate } from '../../../../lib/dates';
import { preCheckKits, type BatchFormLine } from '../../../../lib/batch-form';
import type { Actions, PageServerLoad } from './$types';

type Values = {
	recipe: string;
	batches: string;
	kitIds: string[];
	madeCount: string;
	frozenCount: string;
	date: string;
};

const pad = (n: number) => String(n).padStart(2, '0');

function todayText(timeZone: string) {
	const d = businessDate(new Date(), timeZone);
	return `${d.year}-${pad(d.month)}-${pad(d.day)}`;
}

const wholeNumber = (text: string) => (/^[0-9]+$/.test(text) ? Number(text) : NaN);

/** Same reading for the URL (GET) and the form (POST), so both keep what was typed. */
function readValues(
	get: (k: string) => string | null,
	getAll: (k: string) => string[],
	timeZone: string
): Values {
	return {
		recipe: (get('recipe') ?? '').trim(),
		batches: (get('batches') ?? '').trim(),
		kitIds: getAll('kit').filter(Boolean),
		madeCount: (get('madeCount') ?? '').trim(),
		frozenCount: (get('frozenCount') ?? '0').trim(),
		date: (get('date') ?? '').trim() || todayText(timeZone)
	};
}

export const load: PageServerLoad = ({ url }) => {
	const db = getDb();
	const s = getSettings(db);
	const timeZone = s?.timezone ?? 'UTC';
	const values = readValues(
		(k) => url.searchParams.get(k),
		(k) => url.searchParams.getAll(k),
		timeZone
	);
	const recipes = listRecipes(db).map((r) => {
		const multiplier = lastMultiplier(db, r.id);
		return {
			id: r.id,
			name: r.name,
			yieldCount: r.yieldCount,
			productName: r.product?.name ?? null,
			multiplier,
			kits: waitingKitsFor(db, r.id).map((k) => ({
				id: k.id,
				batches: k.batches,
				costCents: k.costCents,
				text: `${batchesText(k.batches)}, prepped ${weekdayText(k.occurredAt, timeZone)}`
			})),
			lines: r.lines.map((l): BatchFormLine =>
				l.kind === 'extra'
					? { kind: 'extra', costCents: l.costCents, per: l.per }
					: {
							kind: l.kind,
							itemId: l.itemId,
							itemName: l.itemName,
							qty: l.qty,
							unit: l.unit,
							units: l.units,
							onHandBase: l.onHandBase,
							qtyBase: l.qtyBase,
							per: l.per,
							centsPerBase: l.centsPerBase,
							hasCost: l.hasCost,
							inContainer: l.kind === 'ingredient' && l.containerId !== null
						}
			)
		};
	});
	const chosen = recipes.find((r) => r.id === values.recipe);
	if (!chosen) values.recipe = '';
	// A missing or unusable ?batches= falls back to the recipe's last multiplier.
	const asked = wholeNumber(values.batches);
	if (!(asked >= 1 && asked <= 100)) values.batches = String(chosen?.multiplier ?? 1);
	values.kitIds = chosen ? preCheckKits(chosen.kits, Number(values.batches), values.kitIds) : [];
	return { recipes, values, currency: s?.currency ?? 'USD' };
};

export const actions: Actions = {
	default: async ({ request, locals }) => {
		const data = await request.formData();
		const db = getDb();
		const timeZone = getSettings(db)?.timezone ?? 'UTC';
		const values = readValues(
			(k) => {
				const v = data.get(k);
				return typeof v === 'string' ? v : null;
			},
			(k) => data.getAll(k).filter((v): v is string => typeof v === 'string'),
			timeZone
		);
		let id: string;
		try {
			if (!values.recipe) throw new ValidationError({ recipe: 'Choose a recipe' });
			id = recordBatch(db, {
				recipeId: values.recipe,
				batches: wholeNumber(values.batches),
				kitIds: values.kitIds,
				madeCount: wholeNumber(values.madeCount),
				// A cleared freeze box means none frozen.
				frozenCount: values.frozenCount === '' ? 0 : wholeNumber(values.frozenCount),
				occurredAt: parseOccurredAt(values.date, timeZone),
				userId: locals.user?.id ?? null
			});
		} catch (e) {
			if (e instanceof ValidationError) return fail(400, { fields: e.fields, values });
			throw e;
		}
		redirect(303, `/batches/${id}?saved=1`);
	}
};
