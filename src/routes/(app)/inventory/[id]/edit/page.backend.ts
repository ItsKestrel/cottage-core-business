import { error, redirect } from '@sveltejs/kit';
import { ValidationError } from '../../../../../lib/core/errors';
import {
	archiveItem,
	getItem,
	hasStockOrPackages,
	listCategories,
	restoreItem,
	updateItem,
	type ItemInput,
	type ItemKind
} from '../../../../../lib/core/inventory/items';
import {
	canChangeMeasure,
	changeMeasure,
	measurePreview,
	type MeasureInput
} from '../../../../../lib/core/inventory/measure';
import {
	itemHandler,
	measureInput,
	num,
	settingsOrDefault,
	str
} from '../../../../../lib/backend/inventory/item-actions';
import type { BackendActions, BackendEvent } from '../../../../../lib/backend/types';
import { ITEM_FLASH } from '../../../../../lib/core/inventory/flash';
import {
	UNITS,
	cupGramsFromDensity,
	densityFromCupGrams,
	formatQty,
	fromBase,
	unitsFor,
	type Dimension,
	type UnitId
} from '../../../../../lib/units';
import { clock } from '../../../../../lib/core/action-scope';

const DIMENSION_WORDS: Record<MeasureInput['dimension'], string> = {
	mass: 'weight',
	volume: 'volume',
	count: 'count'
};

export const load = async ({ db, params }: BackendEvent) => {
	const item = await getItem(db, params.id);
	if (!item) error(404, 'Item not found');
	const { costWindow } = await settingsOrDefault(db);
	const unit = item.displayUnit;
	return {
		item: {
			id: item.id,
			name: item.name,
			kind: item.kind,
			category: item.category,
			archived: item.archived
		},
		made: item.kind === 'made',
		edit: {
			dimension: item.dimension as Dimension,
			displayUnit: unit,
			gramsPerCup: item.gramsPerMl === null ? '' : formatQty(cupGramsFromDensity(item.gramsPerMl)),
			gramsPerEach: item.gramsPerEach === null ? '' : String(item.gramsPerEach),
			minimum: item.minimumBase === null ? '' : formatQty(fromBase(item.minimumBase, unit, item)),
			costWindow: item.costWindow === null ? '' : String(item.costWindow),
			defaultWindow: costWindow,
			noCost: item.noCost,
			untracked: item.untracked
		},
		units: unitsFor(item).map((u) => ({ id: u, label: UNITS[u].label })),
		categories: await listCategories(db),
		canChangeMeasure: canChangeMeasure(item),
		// With stock or packages the switch has to convert them, so it goes through the sheet.
		measureSheet: await hasStockOrPackages(db, item.id)
	};
};

export const actions = {
	save: itemHandler('save', async ({ db, params }, data, item) => {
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
			costWindow: num(str(data, 'costWindow')),
			noCost: data.get('noCost') === 'on',
			untracked: data.get('untracked') === 'on'
		};
		// Fail before writing anything when the form-level checks found problems.
		if (Object.keys(errors).length) throw new ValidationError(errors);
		await updateItem(db, params.id, input);
		redirect(303, `/inventory/${params.id}?saved=1`);
	}),

	measurePreview: itemHandler('measurePreview', async ({ db }, data, item) => {
		const input = measureInput(data);
		if (input.dimension === item.dimension)
			throw new ValidationError({ dimension: 'Choose a different way to measure it' });
		return { action: 'measurePreview', preview: await measurePreview(db, item.id, input) };
	}),

	changeMeasure: itemHandler('changeMeasure', async ({ db, params, user, flash }, data, item) => {
		const input = measureInput(data);
		const { converted } = await changeMeasure(db, params.id, input, user?.id ?? null, clock());
		const now = `${item.name} is now measured by ${DIMENSION_WORDS[input.dimension]}`;
		flash.set(ITEM_FLASH, converted ? now : `${now}. Recount it when you can.`, '/inventory');
		redirect(303, `/inventory/${params.id}`);
	}),

	archive: itemHandler('archive', async ({ db, params }) => {
		await archiveItem(db, params.id);
		redirect(303, `/inventory/${params.id}`);
	}),

	restore: itemHandler('restore', async ({ db, params }) => {
		await restoreItem(db, params.id);
		redirect(303, `/inventory/${params.id}`);
	})
} satisfies BackendActions;
