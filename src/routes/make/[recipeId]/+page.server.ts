import { error, fail } from '@sveltejs/kit';
import { safeBack } from '../../../lib/back-link';
import { backLabel } from '../../../lib/core/back-label';
import { getDb } from '../../../lib/server/db';
import { ValidationError } from '../../../lib/core/errors';
import { countLot, getLot, moveLot, openLots, writeOffLot } from '../../../lib/core/kitchen/lots';
import type { LotLocation } from '../../../lib/core/kitchen/lots';
import { startingPoints } from '../../../lib/core/kitchen/make';
import { storeSetup } from '../../../lib/core/kitchen/make-plan';
import {
	WARNINGS_COOKIE,
	makeLot,
	shownUnit,
	storedToast,
	timeZoneOf
} from '../../../lib/core/kitchen/make-view';
import { recipeOutline } from '../../../lib/core/recipes/outline';
import { shownText, typedBase } from '../../../lib/lot-amount';
import type { AppDb } from '../../../lib/server/db';
import type { Actions, PageServerLoad } from './$types';
import { mapSeq } from '../../../lib/core/async';
import { runExclusive } from '../../../lib/core/db/lock';

// No money, ever: every field is built here, never spread from a lot or recipe.
export const load: PageServerLoad = ({ params, url, cookies }) =>
	runExclusive(async () => {
		const db = getDb();
		const points = await startingPoints(db, params.recipeId);
		if (!points) error(404, 'Recipe not found');
		const timeZone = await timeZoneOf(db);

		const last = (await recipeOutline(db, params.recipeId, 1))?.blocks.at(-1) ?? null;
		const setup = last ? await storeSetup(db, last.stageId) : null;
		const perBatch =
			setup && setup.basePerBatch !== null && setup.dimension !== 'batch'
				? shownText(setup.basePerBatch, await shownUnit(db, setup.itemId, setup.unitLabel))
				: null;
		let finished: { stageName: string; itemName: string; amountText: string } | null = null;
		if (last && setup) {
			const total = (await openLots(db, { itemIds: [setup.itemId] })).reduce(
				(s, l) => s + l.remainingBase,
				0
			);
			finished = {
				stageName: last.name,
				itemName: setup.itemName,
				amountText: shownText(total, await shownUnit(db, setup.itemId, setup.unitLabel))
			};
		}

		const stored = await storedToast(
			db,
			url.searchParams.get('made'),
			cookies.get(WARNINGS_COOKIE)
		);
		if (cookies.get(WARNINGS_COOKIE) !== undefined)
			cookies.delete(WARNINGS_COOKIE, { path: '/make' });

		const back = safeBack(url.searchParams.get('back'));

		return {
			back,
			backHref: back ?? '/make',
			backText: await backLabel(db, back ?? '/make'),
			recipe: {
				id: points.recipe.id,
				name: points.recipe.name,
				metaText: perBatch ? `1 batch makes ${perBatch}` : null
			},
			sections: await mapSeq(points.sections, async (s) => ({
				stageId: s.stageId,
				stageName: s.stageName,
				/** Set when the stage is in a linked recipe the session's recipe starts from. */
				recipeName: s.recipeId === points.recipe.id ? null : s.recipeName,
				lots: await mapSeq(s.lots, async (l) => await makeLot(db, l, timeZone))
			})),
			finished,
			stored
		};
	});

const LOCATIONS: LotLocation[] = ['pantry', 'fridge', 'freezer'];

const firstMessage = (e: ValidationError) => Object.values(e.fields)[0] ?? e.message;

/**
 * Runs a lot action; a refusal comes back as the form's message, with the lot it was for. The
 * form is read before the database lock, so a slow upload never holds it.
 */
async function lotAction(
	request: Request,
	run: (lotId: string, fd: FormData, db: AppDb) => unknown
) {
	const fd = await request.formData();
	const lotId = String(fd.get('lot') ?? '');
	return runExclusive(async () => {
		try {
			await run(lotId, fd, getDb());
		} catch (e) {
			if (e instanceof ValidationError) return fail(400, { lot: lotId, message: firstMessage(e) });
			throw e;
		}
		return { lot: lotId, done: true };
	});
}

// Move, count and toss a lot from the starting screen. Give away and return are on Inventory.
export const actions: Actions = {
	move: ({ request, locals }) =>
		lotAction(request, async (lotId, fd, db) => {
			const to = String(fd.get('to') ?? '') as LotLocation;
			if (!LOCATIONS.includes(to))
				throw new ValidationError({ location: 'Choose pantry, fridge or freezer' });
			await moveLot(db, lotId, { to, occurredAt: Date.now(), userId: locals.user?.id ?? null });
		}),
	count: ({ request, locals }) =>
		lotAction(request, async (lotId, fd, db) => {
			const lot = await getLot(db, lotId);
			if (!lot) throw new ValidationError({ lot: 'Lot not found' });
			// What the lot holds typed back as shown (rounded) is no change.
			const remainingBase = typedBase(
				String(fd.get('amount') ?? ''),
				await shownUnit(db, lot.itemId, lot.unitLabel),
				[lot.remainingBase]
			);
			if (remainingBase === null) throw new ValidationError({ qty: 'Enter how much is left' });
			await countLot(db, lotId, {
				remainingBase,
				occurredAt: Date.now(),
				userId: locals.user?.id ?? null
			});
		}),
	toss: ({ request, locals }) =>
		lotAction(request, async (lotId, fd, db) => {
			await writeOffLot(db, lotId, {
				kind: 'tossed',
				reason: String(fd.get('reason') ?? ''),
				occurredAt: Date.now(),
				userId: locals.user?.id ?? null
			});
		})
};
