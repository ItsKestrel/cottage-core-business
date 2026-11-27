import { error, fail } from '@sveltejs/kit';
import { getDb } from '../../../lib/server/db';
import { ValidationError } from '../../../lib/server/errors';
import { countLot, getLot, moveLot, openLots, writeOffLot } from '../../../lib/server/kitchen/lots';
import type { LotLocation } from '../../../lib/server/kitchen/lots';
import { startingPoints } from '../../../lib/server/kitchen/make';
import { storeSetup } from '../../../lib/server/kitchen/make-plan';
import {
	WARNINGS_COOKIE,
	makeLot,
	shownUnit,
	timeZoneOf
} from '../../../lib/server/kitchen/make-view';
import { recipeOutline } from '../../../lib/server/recipes/outline';
import { shownText, typedBase } from '../../../lib/lot-amount';
import type { AppDb } from '../../../lib/server/db';
import type { Actions, PageServerLoad } from './$types';

/** What a save just stored ("Stored 46 cookies ..."), from ?made=, and its warnings. */
function storedToast(db: AppDb, made: string | null, rawWarnings: string | undefined) {
	let warnings: string[] = [];
	try {
		const parsed: unknown = rawWarnings ? JSON.parse(rawWarnings) : [];
		if (Array.isArray(parsed)) warnings = parsed.filter((w) => typeof w === 'string').slice(0, 10);
	} catch {
		// A cookie that isn't ours: no warnings.
	}
	if (made === null && !warnings.length) return null;
	const totals = new Map<string, { base: number; itemId: string; unitLabel: string }>();
	for (const id of (made ?? '').split(',').slice(0, 50)) {
		const lot = id ? getLot(db, id) : null;
		if (!lot || lot.voided) continue;
		const t = totals.get(lot.itemName) ?? { base: 0, itemId: lot.itemId, unitLabel: lot.unitLabel };
		t.base += lot.madeBase;
		totals.set(lot.itemName, t);
	}
	const parts = [...totals].map(
		([name, t]) => `${shownText(t.base, shownUnit(db, t.itemId, t.unitLabel))} ${name}`
	);
	return { message: parts.length ? `Stored ${parts.join(', ')}` : 'Saved', warnings };
}

// No money, ever: every field is built here, never spread from a lot or recipe.
export const load: PageServerLoad = ({ params, url, cookies }) => {
	const db = getDb();
	const points = startingPoints(db, params.recipeId);
	if (!points) error(404, 'Recipe not found');
	const timeZone = timeZoneOf(db);

	const last = recipeOutline(db, params.recipeId, 1)?.blocks.at(-1) ?? null;
	const setup = last ? storeSetup(db, last.stageId) : null;
	const perBatch =
		setup && setup.basePerBatch !== null && setup.dimension !== 'batch'
			? shownText(setup.basePerBatch, shownUnit(db, setup.itemId, setup.unitLabel))
			: null;
	let finished: { stageName: string; itemName: string; amountText: string } | null = null;
	if (last && setup) {
		const total = openLots(db, { itemIds: [setup.itemId] }).reduce(
			(s, l) => s + l.remainingBase,
			0
		);
		finished = {
			stageName: last.name,
			itemName: setup.itemName,
			amountText: shownText(total, shownUnit(db, setup.itemId, setup.unitLabel))
		};
	}

	const stored = storedToast(db, url.searchParams.get('made'), cookies.get(WARNINGS_COOKIE));
	if (cookies.get(WARNINGS_COOKIE) !== undefined)
		cookies.delete(WARNINGS_COOKIE, { path: '/make' });

	return {
		recipe: {
			id: points.recipe.id,
			name: points.recipe.name,
			metaText: perBatch ? `1 batch makes ${perBatch}` : null
		},
		sections: points.sections.map((s) => ({
			stageId: s.stageId,
			stageName: s.stageName,
			/** Set when the stage is in a linked recipe the session's recipe starts from. */
			recipeName: s.recipeId === points.recipe.id ? null : s.recipeName,
			lots: s.lots.map((l) => makeLot(db, l, timeZone))
		})),
		finished,
		stored
	};
};

const LOCATIONS: LotLocation[] = ['pantry', 'fridge', 'freezer'];

const firstMessage = (e: ValidationError) => Object.values(e.fields)[0] ?? e.message;

/** Runs a lot action; a refusal comes back as the form's message, with the lot it was for. */
async function lotAction(request: Request, run: (lotId: string, fd: FormData, db: AppDb) => void) {
	const fd = await request.formData();
	const lotId = String(fd.get('lot') ?? '');
	try {
		run(lotId, fd, getDb());
	} catch (e) {
		if (e instanceof ValidationError) return fail(400, { lot: lotId, message: firstMessage(e) });
		throw e;
	}
	return { lot: lotId, done: true };
}

// Move, count and toss a lot from the starting screen. Give away and return are on Inventory.
export const actions: Actions = {
	move: ({ request, locals }) =>
		lotAction(request, (lotId, fd, db) => {
			const to = String(fd.get('to') ?? '') as LotLocation;
			if (!LOCATIONS.includes(to))
				throw new ValidationError({ location: 'Choose pantry, fridge or freezer' });
			moveLot(db, lotId, { to, occurredAt: Date.now(), userId: locals.user?.id ?? null });
		}),
	count: ({ request, locals }) =>
		lotAction(request, (lotId, fd, db) => {
			const lot = getLot(db, lotId);
			if (!lot) throw new ValidationError({ lot: 'Lot not found' });
			// What the lot holds typed back as shown (rounded) is no change.
			const remainingBase = typedBase(
				String(fd.get('amount') ?? ''),
				shownUnit(db, lot.itemId, lot.unitLabel),
				[lot.remainingBase]
			);
			if (remainingBase === null) throw new ValidationError({ qty: 'Enter how much is left' });
			countLot(db, lotId, {
				remainingBase,
				occurredAt: Date.now(),
				userId: locals.user?.id ?? null
			});
		}),
	toss: ({ request, locals }) =>
		lotAction(request, (lotId, fd, db) => {
			writeOffLot(db, lotId, {
				kind: 'tossed',
				reason: String(fd.get('reason') ?? ''),
				occurredAt: Date.now(),
				userId: locals.user?.id ?? null
			});
		})
};
