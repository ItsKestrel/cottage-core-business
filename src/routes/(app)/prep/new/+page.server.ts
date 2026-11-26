import { fail, redirect } from '@sveltejs/kit';
import { getDb } from '../../../../lib/server/db';
import { ValidationError } from '../../../../lib/server/errors';
import { parseOccurredAt } from '../../../../lib/server/inventory/form';
import { markPrepped, prepSheet } from '../../../../lib/server/kitchen/prep';
import { listRecipes } from '../../../../lib/server/recipes/recipes';
import { getSettings } from '../../../../lib/server/settings';
import { businessDate } from '../../../../lib/dates';
import type { Actions, PageServerLoad } from './$types';

type Values = { recipe: string; batches: string; combined: boolean; date: string };

const pad = (n: number) => String(n).padStart(2, '0');

function todayText(timeZone: string) {
	const d = businessDate(new Date(), timeZone);
	return `${d.year}-${pad(d.month)}-${pad(d.day)}`;
}

/** Same reading for the URL (GET) and the form (POST), so both keep what was typed. */
function readValues(get: (k: string) => string | null, timeZone: string): Values {
	const combined = get('combined');
	return {
		recipe: (get('recipe') ?? '').trim(),
		batches: (get('batches') ?? '1').trim(),
		combined: combined === 'on' || combined === '1',
		date: (get('date') ?? '').trim() || todayText(timeZone)
	};
}

const wholeNumber = (text: string) => (/^[0-9]+$/.test(text) ? Number(text) : NaN);

function parseDate(v: Values, timeZone: string): number {
	return parseOccurredAt(v.date, timeZone);
}

export const load: PageServerLoad = ({ url }) => {
	const db = getDb();
	const timeZone = getSettings(db)?.timezone ?? 'UTC';
	const values = readValues((k) => url.searchParams.get(k), timeZone);
	const recipes = listRecipes(db).map((r) => ({
		id: r.id,
		name: r.name,
		canPrep: r.lines.some((l) => l.kind === 'ingredient' && l.containerId)
	}));
	const fields: Record<string, string> = {};
	let sheet = null;
	if (values.recipe) {
		let occurredAt = Date.now();
		try {
			occurredAt = parseDate(values, timeZone);
		} catch (e) {
			if (!(e instanceof ValidationError)) throw e;
			Object.assign(fields, e.fields);
		}
		try {
			sheet = prepSheet(
				db,
				values.recipe,
				wholeNumber(values.batches),
				values.combined,
				occurredAt
			);
		} catch (e) {
			if (!(e instanceof ValidationError)) throw e;
			Object.assign(fields, e.fields);
		}
	}
	return { recipes, values, sheet, fields };
};

export const actions: Actions = {
	default: async ({ request, locals }) => {
		const data = await request.formData();
		const get = (k: string) => {
			const v = data.get(k);
			return typeof v === 'string' ? v : null;
		};
		const db = getDb();
		const timeZone = getSettings(db)?.timezone ?? 'UTC';
		const values = readValues(get, timeZone);
		if (!values.recipe)
			return fail(400, { fields: { recipe: 'Choose a recipe' } as Record<string, string>, values });
		let count: number;
		try {
			const occurredAt = parseDate(values, timeZone);
			count = markPrepped(db, {
				recipeId: values.recipe,
				batches: wholeNumber(values.batches),
				combined: values.combined,
				occurredAt,
				userId: locals.user?.id ?? null
			}).length;
		} catch (e) {
			if (e instanceof ValidationError) return fail(400, { fields: e.fields, values });
			throw e;
		}
		redirect(303, `/prep?prepped=${count}`);
	}
};
