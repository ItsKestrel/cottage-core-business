import { error } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { getDb, type AppDb } from '../../../../lib/server/db';
import { ValidationError } from '../../../../lib/server/errors';
import {
	type Ctx,
	handler,
	centsPerBase,
	num,
	occurredAtFrom,
	parseUnit,
	settingsOrDefault,
	str
} from '../../../../lib/server/inventory/item-actions';
import { itemTab } from '../../../../lib/item-page';
import {
	addPackage,
	archivePackage,
	getItem,
	isAutoLabel,
	listPackages,
	setPackageSize,
	type Item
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
import { unitForRowAt } from '../../../../lib/server/inventory/measure';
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
import { UNITS, formatQty, fromBase, toBase, unitsFor, type UnitId } from '../../../../lib/units';
import { safeBack } from '../../../../lib/back-link';
import { variantUnits } from '../../../../lib/variants';
import {
	archiveVariant,
	createVariant,
	getVariant,
	listVariants,
	restoreVariant,
	updateVariant,
	type Variant,
	type VariantInput
} from '../../../../lib/server/inventory/variants';
import { recipeStages, recipes } from '../../../../lib/server/db/schema';
import { madeItemCost, producingStage } from '../../../../lib/server/recipes/links';
import { defaultLocation } from '../../../../lib/server/kitchen/make-plan';
import { parseMoney } from '../../../../lib/money';
import {
	addStartingLot,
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
import { ITEM_FLASH } from '../../../../lib/server/inventory/flash';
import { creatorName, creatorNames } from '../../../../lib/server/users';
import type { Actions, PageServerLoad } from './$types';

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
	pack: 'Packed',
	take_out: 'Taken out',
	came_back: 'Came back',
	lot_return: 'Came back to a lot'
};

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
function lotRow(l: LotView, timezone: string, names: Map<string, string>) {
	return {
		byName: creatorName(names, l.createdBy),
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

/** An amount of a count unit reads with its label (1 lemon, 2 yolk); others with the unit. */
function unitWord(unit: UnitId, countLabel: string | null): string {
	return unit === 'each' && countLabel ? countLabel : UNITS[unit].label;
}

/** The variants card: only ingredients have one. */
function variantRows(db: AppDb, item: Item) {
	if (item.kind !== 'ingredient') return null;
	const perDisplay = toBase(1, item.displayUnit, item);
	const parentWord = unitWord(item.displayUnit, item.countLabel);
	return listVariants(db, item.id).map((v: Variant) => {
		const gives = formatQty(fromBase(v.yieldBase * perDisplay, v.unit, variantUnits(v)));
		return {
			id: v.id,
			name: v.name,
			yieldText: `1 ${parentWord} gives ${gives} ${unitWord(v.unit, v.countLabel)}`,
			unitId: v.unit,
			countLabel: v.countLabel,
			// A yield to enter again starts blank: the old one means something else now.
			givesInput: v.needsYield ? '' : gives,
			needsYield: v.needsYield
		};
	});
}

function variantInput(data: FormData): VariantInput {
	return {
		name: str(data, 'name'),
		unit: parseUnit(str(data, 'unit')),
		countLabel: str(data, 'countLabel'),
		gives: num(str(data, 'gives')) ?? NaN
	};
}

/** The variant id when it is a variant of this item; otherwise fields.variantId = 'Not found'. */
function ownVariant(itemId: string, variantId: string): string {
	if (getVariant(getDb(), variantId)?.itemId !== itemId)
		throw new ValidationError({ variantId: 'Not found' });
	return variantId;
}

export const load: PageServerLoad = ({ params, url, cookies }) => {
	const db = getDb();
	const item = getItem(db, params.id);
	if (!item) error(404, 'Item not found');
	const { currency, timezone } = settingsOrDefault();
	const { names } = creatorNames(db);
	const view = itemView(item, currency);
	const units = unitsFor(item);
	const state = costState(db, item.id);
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
	const flashRaw = cookies.get(ITEM_FLASH);
	if (flashRaw !== undefined) cookies.delete(ITEM_FLASH, { path: '/inventory' });

	const movementList = listMovements(db, item.id, { includeVoided: showVoided });
	const sources = purchaseSources(db, [
		...state.costBasis.map((e) => e.id),
		...movementList.map((m) => m.id)
	]);

	const derived = derivedSources(db, movementList);

	const n = state.costBasis.length;
	const isMade = item.kind === 'made';
	const costExplanation = item.noCost
		? 'No cost: counts as $0 in every cost'
		: isMade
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
		const stage = producing
			? db
					.select({ name: recipeStages.name })
					.from(recipeStages)
					.where(eq(recipeStages.id, producing.stageId))
					.get()
			: undefined;
		made = {
			recipeId: producing?.recipeId ?? null,
			recipeName: recipe?.name ?? null,
			stageName: stage?.name ?? null,
			lots: openLots(db, { itemIds: [item.id] }).map((l) => lotRow(l, timezone, names)),
			// For Add what's on hand: the amount's unit, the cost of one (null when unknown) to
			// prefill the cost, and where it goes.
			amountLabel:
				item.dimension === 'count'
					? (item.countLabel ?? UNITS.each.label)
					: UNITS[item.displayUnit].label,
			costPerUnitCents: (() => {
				const c = madeItemCost(db, item.id);
				return c.incomplete ? null : c.centsPerBase * toBase(1, item.displayUnit, item);
			})(),
			defaultLocation: defaultLocation(db, item.id, false),
			closed: closedLots(db, item.id).map((l) => lotRow(l, timezone, names))
		};
	}

	return {
		made,
		tab: itemTab(item.kind === 'made', url?.searchParams.get('tab') ?? null),
		item: view,
		// A link from elsewhere can say where Back goes; tab links keep it.
		back: safeBack(url?.searchParams.get('back') ?? null),
		units: units.map((u) => ({ id: u, label: UNITS[u].label })),
		costPerUnit: units.map((u) => ({
			unit: u,
			label: UNITS[u].label,
			text: item.noCost ? 'No cost' : perUnitText(item.avgCostCentsPerBase, u, item, currency)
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
		variants: variantRows(db, item),
		archivedVariants:
			item.kind === 'ingredient'
				? listVariants(db, item.id, { includeArchived: true })
						.filter((v) => v.archived)
						.map((v) => ({ id: v.id, name: v.name }))
				: [],
		/** "One <this> gives": the parent's display unit, by its count label when it has one. */
		variantParent: unitWord(item.displayUnit, item.countLabel),
		measureFlash: flashRaw ?? null
	};
};

const MADE_BY_LOT = 'Made items are counted by lot';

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

export const actions: Actions = {
	packageSize: handler('packageSize', ({ params }, data, item) => {
		const id = ownPackage(params.id, str(data, 'packageId'));
		const size = num(str(data, 'size'));
		setPackageSize(getDb(), id, { size: size ?? NaN, unit: item.displayUnit });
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

	addVariant: handler('addVariant', ({ params }, data) => {
		createVariant(getDb(), params.id, variantInput(data));
	}),

	editVariant: handler('editVariant', ({ params }, data) => {
		updateVariant(getDb(), ownVariant(params.id, str(data, 'variantId')), variantInput(data));
	}),

	archiveVariant: handler('archiveVariant', ({ params }, data) => {
		archiveVariant(getDb(), ownVariant(params.id, str(data, 'variantId')));
	}),

	restoreVariant: handler('restoreVariant', ({ params }, data) => {
		restoreVariant(getDb(), ownVariant(params.id, str(data, 'variantId')));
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

	onHand: handler('onHand', ({ params, locals }, data, item) => {
		const errors: Record<string, string> = {};
		const qty = parseAmount(str(data, 'qty'));
		if (qty === null || !(qty > 0)) errors.qty = 'Enter how much is on hand';
		let costCents: number | null = null;
		try {
			costCents = parseMoney(str(data, 'cost'));
		} catch (e) {
			if (!(e instanceof RangeError)) throw e;
			errors.cost = 'Enter the cost like 4.99, or leave it blank';
		}
		let occurredAt = Date.now();
		try {
			occurredAt = occurredAtFrom(str(data, 'date'));
		} catch (e) {
			if (!(e instanceof ValidationError)) throw e;
			Object.assign(errors, e.fields);
		}
		if (Object.keys(errors).length) throw new ValidationError(errors);
		addStartingLot(getDb(), {
			itemId: params.id,
			amountBase: toBase(qty!, item.displayUnit, item),
			location: str(data, 'location') as LotLocation,
			occurredAt,
			costCents,
			userId: locals.user?.id ?? null
		});
		return { action: 'onHand', ok: true };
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
