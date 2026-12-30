import { fail, redirect } from '@sveltejs/kit';
import { BAD_BARCODE, normalizeBarcode } from '../../../../lib/barcodes';
import {
	attachBarcode,
	barcodeScan,
	barcodeOwnerMessage
} from '../../../../lib/core/inventory/barcodes';
import { ITEM_FLASH } from '../../../../lib/core/inventory/flash';
import { ValidationError } from '../../../../lib/core/errors';
import {
	ARCHIVED_NAME,
	addPackage,
	createItem,
	findItemByName,
	listCategories,
	type ItemInput,
	type ItemKind
} from '../../../../lib/core/inventory/items';
import { num, str } from '../../../../lib/core/inventory/form';
import { recordOpening } from '../../../../lib/core/inventory/ledger';
import {
	UnitConversionError,
	densityFromCupGrams,
	toBase,
	type Dimension,
	type UnitId
} from '../../../../lib/units';
import type { BackendActions, BackendEvent } from '../../../../lib/backend/types';
import { withTransaction } from '../../../../lib/core/db/transaction';
import { clock } from '../../../../lib/core/action-scope';

/**
 * The database part of a scan. Whether the code's name should be looked up (`lookUp`) is left to
 * the page, which asks the barcode endpoint: a backend load makes no network calls.
 */
export const load = async ({ db, url }: BackendEvent) => {
	const raw = url.searchParams.get('barcode');
	return {
		categories: await listCategories(db),
		scan: raw ? await barcodeScan(db, raw) : null
	};
};

export const actions = {
	default: async ({ db, user, flash, formData: data }) => {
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
			cost: str(data, 'cost'),
			barcode: str(data, 'barcode'),
			packageSize: str(data, 'packageSize'),
			packageUnit: str(data, 'packageUnit'),
			packageLabel: str(data, 'packageLabel'),
			noCost: str(data, 'noCost'),
			untracked: str(data, 'untracked')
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

		const code = values.barcode ? normalizeBarcode(values.barcode) : null;
		if (values.barcode) {
			if (!code) fields.barcode = BAD_BARCODE;
			else {
				const owner = await barcodeOwnerMessage(db, code);
				if (owner) fields.barcode = owner;
			}
		}
		const packageSize = num(values.packageSize);
		let barcodeSkipped = false;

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
			minimum: num(values.minimum),
			noCost: values.noCost === 'on',
			untracked: values.untracked === 'on'
		};
		try {
			const saved = await withTransaction(db, async (t) => {
				let item;
				try {
					item = await createItem(t, input);
				} catch (e) {
					if (e instanceof ValidationError) throw new ValidationError({ ...e.fields, ...fields });
					throw e;
				}
				if (Object.keys(fields).length) throw new ValidationError(fields);
				if (onHand !== null && cost !== null) {
					let perBase: number;
					try {
						perBase = (cost * 100) / toBase(1, item.displayUnit, item);
					} catch (e) {
						if (!(e instanceof UnitConversionError)) throw e;
						throw new ValidationError({ displayUnit: e.message });
					}
					await recordOpening(t, {
						itemId: item.id,
						qtyBase: toBase(onHand, item.displayUnit, item),
						unitCostCents: perBase,
						occurredAt: clock(),
						userId: user?.id ?? null
					});
				}
				if (code && packageSize === null) {
					barcodeSkipped = true;
				} else if (code) {
					try {
						const pkg = await addPackage(t, item.id, {
							size: packageSize ?? NaN,
							unit: values.packageUnit as UnitId,
							label: values.packageLabel || undefined
						});
						await attachBarcode(t, pkg.id, code);
					} catch (e) {
						if (!(e instanceof ValidationError)) throw e;
						const mapped = {
							...(e.fields.size ? { packageSize: e.fields.size } : {}),
							...(e.fields.unit ? { packageUnit: e.fields.unit } : {}),
							...(e.fields.barcode ? { barcode: e.fields.barcode } : {})
						};
						throw Object.keys(mapped).length ? new ValidationError(mapped) : e;
					}
				}
				return { id: item.id, name: item.name };
			});
			if (barcodeSkipped)
				flash.set(
					ITEM_FLASH,
					`Added ${saved.name}. The barcode wasn't saved because the package has no size. Add it on this page.`,
					'/inventory'
				);
			redirect(303, `/inventory/${saved.id}`);
		} catch (e) {
			if (e instanceof ValidationError) {
				const archivedId =
					e.fields.name === ARCHIVED_NAME ? (await findItemByName(db, values.name))?.id : undefined;
				return fail(400, { fields: e.fields, values, ...(archivedId ? { archivedId } : {}) });
			}
			throw e;
		}
	}
} satisfies BackendActions;
