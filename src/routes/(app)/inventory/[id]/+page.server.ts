import { error, fail, redirect } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { getDb, type AppDb } from '../../../../lib/server/db';
import { ValidationError } from '../../../../lib/server/errors';
import { getSettings } from '../../../../lib/server/settings';
import { num, parseOccurredAt, str } from '../../../../lib/server/inventory/form';
import {
	addPackage,
	archiveItem,
	archivePackage,
	getItem,
	hasStockOrPackages,
	isAutoLabel,
	isDimensionLocked,
	listCategories,
	listPackages,
	restoreItem,
	setPackageSize,
	updateItem,
	type Item,
	type ItemInput,
	type ItemKind
} from '../../../../lib/server/inventory/items';
import {
	costState,
	derivedSources,
	listMovements,
	overrideAverageCost,
	recordOpening,
	voidMovement,
	type MovementType
} from '../../../../lib/server/inventory/ledger';
import {
	canChangeMeasure,
	changeMeasure,
	measurePreview,
	unitForRowAt,
	type MeasureInput
} from '../../../../lib/server/inventory/measure';
import { setFlashCookie } from '../../../../lib/server/auth/cookies';
import { purchaseSources } from '../../../../lib/server/expenses/expenses';
import { itemView } from '../../../../lib/server/inventory/present';
import {
	attachBarcode,
	barcodesFor,
	detachBarcode
} from '../../../../lib/server/inventory/barcodes';
import { displayBarcode } from '../../../../lib/barcodes';
import { cascadeMessage } from '../../../../lib/cascade-message';
import { formatUnitPrice } from '../../../../lib/money';
import {
	UNITS,
	UnitConversionError,
	cupGramsFromDensity,
	densityFromCupGrams,
	formatQty,
	fromBase,
	toBase,
	unitsFor,
	type Dimension,
	type UnitId
} from '../../../../lib/units';
import { recipes } from '../../../../lib/server/db/schema';
import { producingStage } from '../../../../lib/server/recipes/links';
import {
	closedLots,
	countLot,
	getLot,
	moveLot,
	openLots,
	returnKitLot,
	undoLotClose,
	writeOffLot,
	type LotLocation,
	type LotView
} from '../../../../lib/server/kitchen/lots';
import { lotAmountText } from '../../../../lib/lot-amount';
import { parseAmount } from '../../../../lib/amount';
import type { Cookies } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';

/** Carries the toast of a measure change to the item page it redirects to. */
const MEASURE_FLASH = 'measure-flash';

const DIMENSION_WORDS: Record<MeasureInput['dimension'], string> = {
	mass: 'weight',
	volume: 'volume',
	count: 'count'
};

const LOCALE = 'en-US';
const TYPE_LABELS: Record<MovementType, string> = {
	opening: 'Opening stock',
	adjustment: 'Count adjustment',
	cost_override: 'Cost set by hand',
	purchase: 'Purchase',
	make: 'Used in a make session',
	lot_in: 'Made',
	lot_use: 'Used from a lot',
	lot_adjust: 'Lot adjusted',
	lot_out: 'Lot moved out',
	kit_return: 'Kit returned',
	pack: 'Packed'
};

function settingsOrDefault() {
	return getSettings(getDb()) ?? { currency: 'USD', timezone: 'UTC', costWindow: 3 };
}

const dateText = (ms: number, timeZone: string) =>
	new Intl.DateTimeFormat(LOCALE, {
		timeZone,
		month: 'short',
		day: 'numeric',
		year: 'numeric'
	}).format(new Date(ms));

/** Cost in cents per one `unit` of the item, rounded only for display. */
function perUnitText(centsPerBase: number, unit: UnitId, item: Item, currency: string) {
	const cents = centsPerBase * toBase(1, unit, item);
	return `${formatUnitPrice(cents, currency, LOCALE)} / ${UNITS[unit].label}`;
}

const LOCATION_LABELS: Record<LotLocation, string> = {
	pantry: 'Pantry',
	fridge: 'Fridge',
	freezer: 'Freezer'
};

/** A lot as the item page shows it: no costs, with a closed lot's original size. */
function lotRow(l: LotView, timezone: string) {
	return {
		id: l.id,
		amountText: l.amountText,
		madeText: lotAmountText(l.madeBase, l.unitLabel),
		location: l.location,
		locationText: LOCATION_LABELS[l.location],
		kit: l.kit,
		status: l.status,
		date: dateText(l.occurredAt, timezone),
		sessionId: l.sessionId
	};
}

export const load: PageServerLoad = ({ params, url, cookies }) => {
	const db = getDb();
	const item = getItem(db, params.id);
	if (!item) error(404, 'Item not found');
	const { currency, timezone, costWindow } = settingsOrDefault();
	const view = itemView(item, currency);
	const units = unitsFor(item);
	const state = costState(db, item.id);
	const dimensionLocked = isDimensionLocked(db, item.id);
	const showVoided = url?.searchParams.get('voided') === '1';
	const unit = item.displayUnit;
	const qty = (base: number) => `${formatQty(fromBase(base, unit, item))} ${UNITS[unit].label}`;
	// A row recorded before an unconverted switch reads in the unit it was recorded in.
	const rowUnits = (at: number) => {
		const u = unitForRowAt(db, item.id, at);
		return { unit: u.displayUnit, ref: { ...item, dimension: u.dimension } };
	};
	const rowQty = (base: number, at: number) => {
		const { unit: u, ref } = rowUnits(at);
		return `${formatQty(fromBase(base, u, ref))} ${UNITS[u].label}`;
	};
	const rowCost = (cents: number, at: number) => {
		const { unit: u, ref } = rowUnits(at);
		return perUnitText(cents, u, ref, currency);
	};
	const flashRaw = cookies.get(MEASURE_FLASH);
	if (flashRaw !== undefined) cookies.delete(MEASURE_FLASH, { path: '/inventory' });

	const movementList = listMovements(db, item.id, { includeVoided: showVoided });
	const sources = purchaseSources(db, [
		...state.costBasis.map((e) => e.id),
		...movementList.map((m) => m.id)
	]);

	const derived = derivedSources(db, movementList);

	const n = state.costBasis.length;
	const isMade = item.kind === 'made';
	const costExplanation = isMade
		? n === 0
			? `${view.costText}, nothing made yet`
			: `${view.costText}, average of ${n === 1 ? 'the last lot made' : `the last ${n} lots made`}`
		: n === 0
			? `${view.costText}, no purchases yet`
			: `${view.costText}, average of ${n === 1 ? 'the last purchase' : `the last ${n} purchases`}`;

	const packageList = listPackages(db, item.id);
	const codes = barcodesFor(
		db,
		packageList.map((p) => p.id)
	);

	let made = null;
	if (item.kind === 'made') {
		const producing = producingStage(db, item.id);
		const recipe = producing
			? db
					.select({ name: recipes.name })
					.from(recipes)
					.where(eq(recipes.id, producing.recipeId))
					.get()
			: undefined;
		made = {
			recipeId: producing?.recipeId ?? null,
			recipeName: recipe?.name ?? null,
			lots: openLots(db, { itemIds: [item.id] }).map((l) => lotRow(l, timezone)),
			closed: closedLots(db, item.id).map((l) => lotRow(l, timezone))
		};
	}

	return {
		made,
		item: view,
		edit: {
			dimension: item.dimension as Dimension,
			displayUnit: unit,
			gramsPerCup: item.gramsPerMl === null ? '' : formatQty(cupGramsFromDensity(item.gramsPerMl)),
			gramsPerEach: item.gramsPerEach === null ? '' : String(item.gramsPerEach),
			minimum: item.minimumBase === null ? '' : formatQty(fromBase(item.minimumBase, unit, item)),
			costWindow: item.costWindow === null ? '' : String(item.costWindow),
			defaultWindow: costWindow
		},
		units: units.map((u) => ({ id: u, label: UNITS[u].label })),
		categories: listCategories(db),
		costPerUnit: units.map((u) => ({
			unit: u,
			label: UNITS[u].label,
			text: perUnitText(item.avgCostCentsPerBase, u, item, currency)
		})),
		costExplanation,
		costBasis: state.costBasis.map((e) => ({
			id: e.id,
			date: dateText(e.occurredAt, timezone),
			type: TYPE_LABELS[e.type],
			store: sources.get(e.id)?.payeeName ?? null,
			expenseId: sources.get(e.id)?.expenseId ?? null,
			text: rowCost(e.unitCostCents ?? 0, e.occurredAt)
		})),
		packages: packageList.map((p) => ({
			id: p.id,
			// An automatic label spells out the old size, which is stale until re-entered.
			label: p.needsSize && isAutoLabel(p.label) ? 'Package' : p.label,
			sizeText: p.needsSize ? null : qty(p.sizeBase),
			needsSize: p.needsSize,
			barcodes: (codes.get(p.id) ?? []).map((code) => ({ code, text: displayBarcode(code) }))
		})),
		movements: movementList.map((m) => ({
			id: m.id,
			expenseId: sources.get(m.id)?.expenseId ?? null,
			sessionId: derived.get(m.id)?.sessionId ?? null,
			packId: derived.get(m.id)?.packId ?? null,
			// Lot rows are voided through their lot (linked from Task 9), never here.
			lotId: m.lotId,
			date: dateText(m.occurredAt, timezone),
			type: TYPE_LABELS[m.type],
			qtyText:
				m.qtyBase === 0 ? null : `${m.qtyBase > 0 ? '+' : ''}${rowQty(m.qtyBase, m.occurredAt)}`,
			costText: m.unitCostCents === null ? null : rowCost(m.unitCostCents, m.occurredAt),
			note: m.note,
			voided: m.voided,
			voidReason: m.voidReason
		})),
		showVoided,
		dimensionLocked,
		canChangeMeasure: canChangeMeasure(item),
		// With stock or packages the switch has to convert them, so it goes through the sheet.
		measureSheet: hasStockOrPackages(db, item.id),
		measureFlash: flashRaw ?? null
	};
};

const MADE_BY_LOT = 'Made items are counted by lot';

type Ctx = {
	request: Request;
	params: { id: string };
	locals: App.Locals;
	cookies: Cookies;
	url: URL;
};

/** Wraps an action: validation and unit errors become fail(400, { action, fields, values }). */
function handler(
	action: string,
	fn: (ctx: Ctx, data: FormData, item: Item) => void | Record<string, unknown>
) {
	return async (ctx: Ctx) => {
		const data = await ctx.request.formData();
		const db = getDb();
		const item = getItem(db, ctx.params.id);
		if (!item) error(404, 'Item not found');
		const values = Object.fromEntries(
			[...data.entries()].filter((e): e is [string, string] => typeof e[1] === 'string')
		);
		try {
			return fn(ctx, data, item) ?? { action, ok: true };
		} catch (e) {
			if (e instanceof ValidationError) return fail(400, { action, fields: e.fields, values });
			if (e instanceof UnitConversionError)
				return fail(400, { action, fields: { unit: e.message }, values });
			throw e;
		}
	};
}

/** The package id when it is an active package of this item; otherwise fields.id = 'Not found'. */
function ownPackage(itemId: string, packageId: string): string {
	if (!listPackages(getDb(), itemId).some((p) => p.id === packageId))
		throw new ValidationError({ id: 'Not found' });
	return packageId;
}

/** The lot id when the lot belongs to this item; otherwise fields.lot = 'Lot not found'. */
function ownLot(itemId: string, lotId: string): string {
	if (getLot(getDb(), lotId)?.itemId !== itemId)
		throw new ValidationError({ lot: 'Lot not found' });
	return lotId;
}

function writeOff(
	{ params, locals }: Ctx,
	data: FormData,
	kind: 'tossed' | 'given_away'
): undefined {
	const lot = ownLot(params.id, str(data, 'lotId'));
	writeOffLot(getDb(), lot, {
		kind,
		reason: str(data, 'reason'),
		occurredAt: occurredAtFrom(str(data, 'date')),
		userId: locals.user?.id ?? null
	});
}

const parseUnit = (s: string): UnitId => (Object.hasOwn(UNITS, s) ? (s as UnitId) : ('' as UnitId));

/** Calendar date (yyyy-mm-dd) in the business time zone as local noon, or now when blank/today. */
const occurredAtFrom = (dateStr: string) => parseOccurredAt(dateStr, settingsOrDefault().timezone);

/** Cents per base unit from a price typed per `unit`; not rounded. */
function centsPerBase(costText: string, unit: UnitId, item: Item, field = 'cost'): number {
	const cost = num(costText);
	if (cost === null || !(Number.isFinite(cost) && cost >= 0))
		throw new ValidationError({ [field]: 'Cost must be 0 or more' });
	return (cost * 100) / toBase(1, unit, item);
}

/** The switch a measure form asks for: the dimension and the weights typed with it. */
function measureInput(data: FormData): MeasureInput {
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

export const actions: Actions = {
	save: handler('save', ({ params }, data, item) => {
		const gramsPerCup = num(str(data, 'gramsPerCup'));
		const errors: Record<string, string> = {};
		if (gramsPerCup !== null && !(Number.isFinite(gramsPerCup) && gramsPerCup > 0))
			errors.gramsPerCup = 'Must be greater than 0';
		const input: ItemInput = {
			name: str(data, 'name'),
			// A made item's kind, dimension and unit follow its recipe stage; never taken from the form.
			kind: (item.kind === 'made' ? 'made' : str(data, 'kind') || item.kind) as ItemKind,
			category: str(data, 'category') || null,
			dimension: (item.kind === 'made'
				? item.dimension
				: str(data, 'dimension') || item.dimension) as Dimension,
			displayUnit: (item.kind === 'made'
				? item.displayUnit
				: str(data, 'displayUnit') || item.displayUnit) as UnitId,
			gramsPerMl:
				gramsPerCup !== null && Number.isFinite(gramsPerCup) && gramsPerCup > 0
					? densityFromCupGrams(gramsPerCup)
					: null,
			gramsPerEach: num(str(data, 'gramsPerEach')),
			// Made items' batch factor has no form field yet; keep what is stored.
			basePerBatch: item.basePerBatch,
			countLabel: item.countLabel,
			minimum: num(str(data, 'minimum')),
			costWindow: num(str(data, 'costWindow'))
		};
		// Fail before writing anything when the form-level checks found problems.
		if (Object.keys(errors).length) throw new ValidationError(errors);
		updateItem(getDb(), params.id, input);
	}),

	measurePreview: handler('measurePreview', (_ctx, data, item) => {
		const input = measureInput(data);
		if (input.dimension === item.dimension)
			throw new ValidationError({ dimension: 'Choose a different way to measure it' });
		return { action: 'measurePreview', preview: measurePreview(getDb(), item.id, input) };
	}),

	changeMeasure: handler('changeMeasure', ({ params, locals, cookies, url }, data, item) => {
		const input = measureInput(data);
		const { converted } = changeMeasure(
			getDb(),
			params.id,
			input,
			locals.user?.id ?? null,
			Date.now()
		);
		const now = `${item.name} is now measured by ${DIMENSION_WORDS[input.dimension]}`;
		setFlashCookie(
			cookies,
			url,
			MEASURE_FLASH,
			converted ? now : `${now}. Recount it when you can.`,
			'/inventory'
		);
		redirect(303, `/inventory/${params.id}`);
	}),

	packageSize: handler('packageSize', ({ params }, data, item) => {
		const id = ownPackage(params.id, str(data, 'packageId'));
		const size = num(str(data, 'size'));
		setPackageSize(getDb(), id, { size: size ?? NaN, unit: item.displayUnit });
	}),

	archive: handler('archive', ({ params }) => {
		archiveItem(getDb(), params.id);
	}),

	restore: handler('restore', ({ params }) => {
		restoreItem(getDb(), params.id);
	}),

	addPackage: handler('addPackage', ({ params }, data) => {
		const size = num(str(data, 'size'));
		const barcode = str(data, 'barcode');
		// One transaction: a barcode that is taken or misread leaves no package behind.
		getDb().transaction((tx) => {
			const t = tx as unknown as AppDb;
			const pkg = addPackage(t, params.id, {
				size: size ?? NaN,
				unit: parseUnit(str(data, 'unit')),
				label: str(data, 'label')
			});
			if (barcode) attachBarcode(t, pkg.id, barcode);
		});
	}),

	archivePackage: handler('archivePackage', ({ params }, data) => {
		const id = ownPackage(params.id, str(data, 'id'));
		archivePackage(getDb(), id);
	}),

	addBarcode: handler('addBarcode', ({ params }, data) => {
		const id = ownPackage(params.id, str(data, 'packageId'));
		attachBarcode(getDb(), id, str(data, 'barcode'));
	}),

	removeBarcode: handler('removeBarcode', ({ params }, data) => {
		const id = ownPackage(params.id, str(data, 'packageId'));
		detachBarcode(getDb(), id, str(data, 'code'));
	}),

	opening: handler('opening', ({ params, locals }, data, item) => {
		if (item.kind === 'made') throw new ValidationError({ qty: MADE_BY_LOT });
		const unit = parseUnit(str(data, 'unit'));
		if (!unit) throw new ValidationError({ unit: 'Choose a unit' });
		const qty = num(str(data, 'qty'));
		const errors: Record<string, string> = {};
		if (qty === null || !(Number.isFinite(qty) && qty > 0))
			errors.qty = 'Quantity must be greater than 0';
		let perBase = 0;
		try {
			perBase = centsPerBase(str(data, 'cost'), unit, item);
		} catch (e) {
			if (!(e instanceof ValidationError)) throw e;
			Object.assign(errors, e.fields);
		}
		let occurredAt = Date.now();
		try {
			occurredAt = occurredAtFrom(str(data, 'date'));
		} catch (e) {
			if (!(e instanceof ValidationError)) throw e;
			Object.assign(errors, e.fields);
		}
		const qtyBase = toBase(qty ?? 0, unit, item);
		if (Object.keys(errors).length) throw new ValidationError(errors);
		const { cascade } = recordOpening(getDb(), {
			itemId: params.id,
			qtyBase,
			unitCostCents: perBase,
			occurredAt,
			userId: locals.user?.id ?? null
		});
		return { action: 'opening', ok: true, recosted: cascadeMessage(cascade) };
	}),

	setCost: handler('setCost', ({ params, locals }, data, item) => {
		if (item.kind === 'made')
			throw new ValidationError({ cost: 'A made item costs what went into its lots' });
		const { cascade } = overrideAverageCost(getDb(), {
			itemId: params.id,
			unitCostCents: centsPerBase(str(data, 'cost'), item.displayUnit, item),
			occurredAt: Date.now(),
			userId: locals.user?.id ?? null
		});
		return { action: 'setCost', ok: true, recosted: cascadeMessage(cascade) };
	}),

	moveLot: handler('moveLot', ({ params, locals }, data) => {
		const lot = ownLot(params.id, str(data, 'lotId'));
		moveLot(getDb(), lot, {
			to: str(data, 'to') as LotLocation,
			occurredAt: occurredAtFrom(str(data, 'date')),
			userId: locals.user?.id ?? null
		});
	}),

	countLot: handler('countLot', ({ params, locals }, data) => {
		const lot = ownLot(params.id, str(data, 'lotId'));
		const qty = parseAmount(str(data, 'qty'));
		if (qty === null || qty < 0) throw new ValidationError({ qty: 'Enter how much is left' });
		countLot(getDb(), lot, {
			remainingBase: qty,
			occurredAt: occurredAtFrom(str(data, 'date')),
			userId: locals.user?.id ?? null
		});
	}),

	toss: handler('toss', (ctx, data) => writeOff(ctx, data, 'tossed')),

	giveAway: handler('giveAway', (ctx, data) => writeOff(ctx, data, 'given_away')),

	returnLot: handler('returnLot', ({ params, locals }, data) => {
		const lot = ownLot(params.id, str(data, 'lotId'));
		returnKitLot(getDb(), lot, {
			occurredAt: occurredAtFrom(str(data, 'date')),
			userId: locals.user?.id ?? null
		});
	}),

	undoClose: handler('undoClose', ({ params }, data) => {
		const lot = ownLot(params.id, str(data, 'lotId'));
		undoLotClose(getDb(), lot, str(data, 'reason'), Date.now());
	}),

	void: handler('void', ({ params }, data) => {
		const id = str(data, 'id');
		if (!listMovements(getDb(), params.id, { includeVoided: true }).some((m) => m.id === id))
			throw new ValidationError({ id: 'Not found' });
		const cascade = voidMovement(getDb(), id, str(data, 'reason'), Date.now());
		return { action: 'void', ok: true, recosted: cascadeMessage(cascade) };
	})
};
