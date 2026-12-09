import { fail, redirect } from '@sveltejs/kit';
import { BAD_BARCODE, normalizeBarcode } from '../../../../lib/barcodes';
import { setFlashCookie } from '../../../../lib/server/auth/cookies';
import { getDb } from '../../../../lib/server/db';
import {
	attachBarcode,
	barcodeScan,
	scanAnswer,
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
import type { Actions, PageServerLoad } from './$types';
import { withTransaction } from '../../../../lib/core/db/transaction';
import { runExclusive } from '../../../../lib/core/db/lock';

export const load: PageServerLoad = async ({ url, fetch }) => {
	const raw = url.searchParams.get('barcode');
	const { categories, scan } = await runExclusive(async () => {
		const db = getDb();
		return {
			categories: await listCategories(db),
			scan: raw ? await barcodeScan(db, raw) : null
		};
	});
	// The name lookup goes over the network: outside the lock, so other requests don't wait on it.
	const answer = scan?.code ? await scanAnswer(scan, fetch) : null;
	return {
		categories,
		scan: answer?.code ? { code: answer.code, known: answer.known, name: answer.name } : null
	};
};

export const actions: Actions = {
	default: async ({ request, locals, cookies, url }) => {
		const data = await request.formData();
		return runExclusive(async () => {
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

			const db = getDb();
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
							occurredAt: Date.now(),
							userId: locals.user?.id ?? null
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
					setFlashCookie(
						cookies,
						url,
						ITEM_FLASH,
						`Added ${saved.name}. The barcode wasn't saved because the package has no size. Add it on this page.`,
						'/inventory'
					);
				redirect(303, `/inventory/${saved.id}`);
			} catch (e) {
				if (e instanceof ValidationError) {
					const archivedId =
						e.fields.name === ARCHIVED_NAME
							? (await findItemByName(db, values.name))?.id
							: undefined;
					return fail(400, { fields: e.fields, values, ...(archivedId ? { archivedId } : {}) });
				}
				throw e;
			}
		});
	}
};
