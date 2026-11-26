import { error, fail } from '@sveltejs/kit';
import { getDb, type AppDb } from '../../../../lib/server/db';
import { ValidationError } from '../../../../lib/server/errors';
import { getSettings } from '../../../../lib/server/settings';
import { num, parseOccurredAt, str } from '../../../../lib/server/inventory/form';
import {
	addPackage,
	archiveItem,
	archivePackage,
	getItem,
	isDimensionLocked,
	listCategories,
	listPackages,
	restoreItem,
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

export const load: PageServerLoad = ({ params, url }) => {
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

	const movementList = listMovements(db, item.id, { includeVoided: showVoided });
	const sources = purchaseSources(db, [
		...state.costBasis.map((e) => e.id),
		...movementList.map((m) => m.id)
	]);

	const derived = derivedSources(db, movementList);

	const n = state.costBasis.length;
	const costExplanation =
		n === 0
			? `${view.costText}, no purchases yet`
			: `${view.costText}, average of ${n === 1 ? 'the last purchase' : `the last ${n} purchases`}`;

	const packageList = listPackages(db, item.id);
	const codes = barcodesFor(
		db,
		packageList.map((p) => p.id)
	);

	return {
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
			text: perUnitText(e.unitCostCents ?? 0, unit, item, currency)
		})),
		packages: packageList.map((p) => ({
			id: p.id,
			label: p.label,
			sizeText: qty(p.sizeBase),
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
			qtyText: m.qtyBase === 0 ? null : `${m.qtyBase > 0 ? '+' : ''}${qty(m.qtyBase)}`,
			costText:
				m.unitCostCents === null ? null : perUnitText(m.unitCostCents, unit, item, currency),
			note: m.note,
			voided: m.voided,
			voidReason: m.voidReason
		})),
		showVoided,
		dimensionLocked
	};
};

type Ctx = { request: Request; params: { id: string }; locals: App.Locals };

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

export const actions: Actions = {
	save: handler('save', ({ params }, data, item) => {
		const gramsPerCup = num(str(data, 'gramsPerCup'));
		const errors: Record<string, string> = {};
		if (gramsPerCup !== null && !(Number.isFinite(gramsPerCup) && gramsPerCup > 0))
			errors.gramsPerCup = 'Must be greater than 0';
		const input: ItemInput = {
			name: str(data, 'name'),
			kind: (str(data, 'kind') || item.kind) as ItemKind,
			category: str(data, 'category') || null,
			dimension: (str(data, 'dimension') || item.dimension) as Dimension,
			displayUnit: (str(data, 'displayUnit') || item.displayUnit) as UnitId,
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
		const { cascade } = overrideAverageCost(getDb(), {
			itemId: params.id,
			unitCostCents: centsPerBase(str(data, 'cost'), item.displayUnit, item),
			occurredAt: Date.now(),
			userId: locals.user?.id ?? null
		});
		return { action: 'setCost', ok: true, recosted: cascadeMessage(cascade) };
	}),

	void: handler('void', ({ params }, data) => {
		const id = str(data, 'id');
		if (!listMovements(getDb(), params.id, { includeVoided: true }).some((m) => m.id === id))
			throw new ValidationError({ id: 'Not found' });
		const cascade = voidMovement(getDb(), id, str(data, 'reason'), Date.now());
		return { action: 'void', ok: true, recosted: cascadeMessage(cascade) };
	})
};
