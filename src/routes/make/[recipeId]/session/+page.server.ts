import { error, fail, redirect } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { safeBack, withBack } from '../../../../lib/back-link';
import { getDb, type AppDb } from '../../../../lib/server/db';
import { orders, recipes } from '../../../../lib/core/db/schema';
import { ValidationError } from '../../../../lib/core/errors';
import { setFlashCookie } from '../../../../lib/server/auth/cookies';
import { getLot, type LotLocation } from '../../../../lib/core/kitchen/lots';
import {
	planSession,
	saveSession,
	type LinkChoice,
	type PlanStage,
	type SessionStart
} from '../../../../lib/core/kitchen/make';
import { storeSetup } from '../../../../lib/core/kitchen/make-plan';
import { isOpen, orderTitle } from '../../../../lib/core/orders/orders';
import {
	WARNINGS_COOKIE,
	makeLot,
	makeStage,
	sessionWarnings,
	shownUnit,
	timeZoneOf
} from '../../../../lib/core/kitchen/make-view';
import { parseOccurredAt } from '../../../../lib/core/inventory/form';
import { parseAmount } from '../../../../lib/amount';
import { todayYmd } from '../../../../lib/dates';
import { can } from '../../../../lib/areas';
import { amountNumber, lotAmountText, shownText, typedBase } from '../../../../lib/lot-amount';
import type { Actions, PageServerLoad } from './$types';
import { mapSeq } from '../../../../lib/core/async';
import { runExclusive } from '../../../../lib/core/db/lock';

const EPSILON = 1e-9;

/**
 * The session's start from the page URL: `from=scratch&batches=1.5`, or
 * `from=<stageId>&lot=<lotId>:<qty>&lot=...` with each qty in the lot's base unit.
 */
function startOf(recipeId: string, url: URL): SessionStart {
	const from = url.searchParams.get('from');
	if (from === 'scratch')
		return {
			recipeId,
			from: { kind: 'scratch', batches: parseAmount(url.searchParams.get('batches') ?? '') ?? NaN }
		};
	if (!from) throw new ValidationError({ from: 'Choose where to start' });
	const lots = url.searchParams.getAll('lot').map((v) => {
		const i = v.lastIndexOf(':');
		const qty = i < 0 ? '' : v.slice(i + 1);
		return { lotId: i < 0 ? v : v.slice(0, i), qtyBase: qty.trim() === '' ? NaN : Number(qty) };
	});
	return { recipeId, from: { kind: 'lots', stageId: from, lots } };
}

/** Keeps the page the baker came from on the starting screen's URL. */
const withBackOf = (href: string, url: URL) => {
	const back = safeBack(url.searchParams.get('back'));
	return back ? withBack(href, back) : href;
};

const firstMessage = (e: ValidationError) => Object.values(e.fields)[0] ?? e.message;

function findStage(stages: PlanStage[], id: string): PlanStage | null {
	for (const s of stages) {
		if (s.stageId === id) return s;
		for (const l of s.links) {
			const found = findStage(l.stages, id);
			if (found) return found;
		}
	}
	return null;
}

/**
 * The order the session is made for, from `?order=<id>`: only an open order, and only for a user
 * who can open Orders. Anything else is ignored.
 */
function orderFor(db: AppDb, url: URL, user: App.Locals['user']) {
	const id = url.searchParams.get('order');
	if (!id || !user || !can(user.areas, 'orders')) return null;
	const o = db
		.select({
			id: orders.id,
			number: orders.number,
			customerName: orders.customerName,
			status: orders.status
		})
		.from(orders)
		.where(eq(orders.id, id))
		.get();
	return o && isOpen(o.status) ? { id: o.id, title: orderTitle(o) } : null;
}

function requireRecipe(db: AppDb, id: string) {
	const r = db
		.select({ id: recipes.id, name: recipes.name, photo: recipes.photo })
		.from(recipes)
		.where(eq(recipes.id, id))
		.get();
	if (!r) error(404, 'Recipe not found');
	return r;
}

// No money, ever: every field is built here, never spread from the plan or a lot.
export const load: PageServerLoad = ({ params, url, locals }) =>
	runExclusive(async () => {
		const db = getDb();
		const recipe = requireRecipe(db, params.recipeId);
		let start, plan;
		try {
			start = startOf(params.recipeId, url);
			plan = await planSession(db, start);
		} catch (e) {
			if (e instanceof ValidationError) error(400, firstMessage(e));
			throw e;
		}
		const timeZone = await timeZoneOf(db);

		// What the session starts from: the lots it uses, what's taken and what stays.
		const startStage = plan.startStageId ? findStage(plan.blocks, plan.startStageId) : null;
		const stageWord = (startStage?.name ?? '').toLowerCase();
		const startLots = start.from.kind === 'lots' ? start.from.lots : [];
		const using = await mapSeq(startLots, async (p) => {
			const lot = (await getLot(db, p.lotId))!;
			return { lot, view: await makeLot(db, lot, timeZone), qtyBase: p.qtyBase };
		});
		const used = using.map(({ lot, view, qtyBase }) => {
			const left = lot.remainingBase - qtyBase;
			const all = left <= EPSILON;
			return {
				text: all
					? `${shownText(qtyBase, view.shown)} ${stageWord}`
					: `${amountNumber(qtyBase / view.shown.factor, view.shown.label)} of ${shownText(lot.remainingBase, view.shown)} ${stageWord}`,
				stays: all ? null : `${shownText(left, view.shown)} stays in the ${lot.location}`
			};
		});
		const metaText = using.length
			? `Using ${using
					.map(
						({ view, qtyBase }) =>
							`${shownText(qtyBase, view.shown)} ${stageWord} (${view.dayText}, ${view.location})`
					)
					.join(' and ')}`
			: `From scratch - ${lotAmountText(plan.batches, 'batch')}`;
		const startUnit = using[0]?.lot.unitLabel ?? 'batch';

		return {
			recipe: { id: recipe.id, name: recipe.name, photo: recipe.photo !== null },
			batches: plan.batches,
			/** The order it is made for: "For order #12 Jane Doe", linking back. */
			order: orderFor(db, url, locals.user),
			/** The latest day the stop sheet can be dated, in the business time zone. */
			today: todayYmd(timeZone),
			metaText,
			used,
			stages: plan.blocks.map(makeStage),
			/** "Check before making": short ingredients and lines that can't be used. No money. */
			warnings: await sessionWarnings(db, plan),
			stops: await mapSeq(plan.stops, async (s) => {
				const setup = await storeSetup(db, s.stageId);
				return {
					stageId: s.stageId,
					label: s.label,
					outputName: s.outputName,
					expectedBase: s.expectedBase,
					shown: setup
						? await shownUnit(db, setup.itemId, s.unitLabel)
						: { label: s.unitLabel, factor: 1 },
					/** The count is in another unit from here on (dough in batches, balls in cookies). */
					unitChanges: s.unitLabel !== startUnit,
					kit: s.kit,
					defaultLocation: s.defaultLocation
				};
			}),
			linkChoices: await mapSeq(plan.linkChoices, async (c) => ({
				lineKey: c.lineKey,
				itemName: c.itemName,
				neededBase: c.neededBase,
				lots: await mapSeq(c.lots, async (l) => await makeLot(db, l, timeZone))
			}))
		};
	});

const LOCATIONS: LotLocation[] = ['pantry', 'fridge', 'freezer'];

/** What the plan expects at a stop, when it can say; a start it can't plan saves to a refusal. */
async function expectedAt(db: AppDb, start: SessionStart, stopStageId: string): Promise<number[]> {
	try {
		const e = (await planSession(db, start)).stops.find(
			(s) => s.stageId === stopStageId
		)?.expectedBase;
		return e === null || e === undefined ? [] : [e];
	} catch (e) {
		if (e instanceof ValidationError) return [];
		throw e;
	}
}

/** The posted link choices: `{ [lineKey]: { kind: 'use', lots } | { kind: 'make', batches } }`. */
function linksOf(raw: FormDataEntryValue | null): Record<string, LinkChoice> | null {
	try {
		const v: unknown = JSON.parse(String(raw ?? '{}'));
		return v && typeof v === 'object' && !Array.isArray(v)
			? (v as Record<string, LinkChoice>)
			: null;
	} catch {
		return null;
	}
}

export const actions: Actions = {
	save: async ({ params, url, request, locals, cookies }) => {
		const fd = await request.formData();
		return runExclusive(async () => {
			const db = getDb();
			requireRecipe(db, params.recipeId);
			const stopStageId = String(fd.get('stop') ?? '');
			const countText = String(fd.get('count') ?? '');
			if (parseAmount(countText) === null) return fail(400, { message: 'Enter how many you made' });
			const location = String(fd.get('location') ?? '') as LotLocation;
			if (!LOCATIONS.includes(location))
				return fail(400, { message: 'Choose pantry, fridge or freezer' });
			const links = linksOf(fd.get('links'));
			if (!links) return fail(400, { message: 'Choose how to get each linked item' });
			// The count is typed in the unit it's shown in (kg for a dough set up in kg); the expected
			// amount typed back as shown (rounded) is exactly what's expected.
			const setup = await storeSetup(db, stopStageId);
			const shown = setup
				? await shownUnit(db, setup.itemId, setup.unitLabel)
				: { label: '', factor: 1 };
			const count = typedBase(
				countText,
				shown,
				await expectedAt(db, startOf(params.recipeId, url), stopStageId)
			)!;

			let result;
			try {
				// A backdated day is stored at noon; blank or today is now.
				const occurredAt = parseOccurredAt(
					String(fd.get('date') ?? '').trim(),
					await timeZoneOf(db)
				);
				result = await saveSession(db, {
					...startOf(params.recipeId, url),
					stopStageId,
					count,
					location,
					separateKits: fd.get('separateKits') === '1',
					links,
					occurredAt,
					userId: locals.user?.id ?? null,
					orderId: orderFor(db, url, locals.user)?.id ?? null
				});
			} catch (e) {
				if (e instanceof ValidationError) return fail(400, { message: firstMessage(e) });
				throw e;
			}
			// Made for an order: back to the order's Kitchen tab, which shows the same toast.
			const orderId = orderFor(db, url, locals.user)?.id ?? null;
			if (result.warnings.length)
				setFlashCookie(
					cookies,
					url,
					WARNINGS_COOKIE,
					JSON.stringify(result.warnings),
					orderId ? '/orders' : '/make'
				);
			const made = result.lotIds.join(',');
			redirect(
				303,
				orderId
					? `/orders/${orderId}?tab=kitchen&made=${made}`
					: withBackOf(`/make/${params.recipeId}?made=${made}`, url)
			);
		});
	}
};
