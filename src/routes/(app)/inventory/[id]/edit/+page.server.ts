import { error, redirect } from '@sveltejs/kit';
import { getDb } from '../../../../../lib/server/db';
import { ValidationError } from '../../../../../lib/server/errors';
import {
	archiveItem,
	getItem,
	hasStockOrPackages,
	listCategories,
	restoreItem,
	updateItem,
	type ItemInput,
	type ItemKind
} from '../../../../../lib/server/inventory/items';
import {
	canChangeMeasure,
	changeMeasure,
	measurePreview,
	type MeasureInput
} from '../../../../../lib/server/inventory/measure';
import {
	handler,
	measureInput,
	num,
	settingsOrDefault,
	str
} from '../../../../../lib/server/inventory/item-actions';
import { setFlashCookie } from '../../../../../lib/server/auth/cookies';
import { ITEM_FLASH } from '../../../../../lib/server/inventory/flash';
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
import type { Actions, PageServerLoad } from './$types';

const DIMENSION_WORDS: Record<MeasureInput['dimension'], string> = {
	mass: 'weight',
	volume: 'volume',
	count: 'count'
};

export const load: PageServerLoad = ({ params }) => {
	const db = getDb();
	const item = getItem(db, params.id);
	if (!item) error(404, 'Item not found');
	const { costWindow } = settingsOrDefault();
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
		categories: listCategories(db),
		canChangeMeasure: canChangeMeasure(item),
		// With stock or packages the switch has to convert them, so it goes through the sheet.
		measureSheet: hasStockOrPackages(db, item.id)
	};
};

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
			costWindow: num(str(data, 'costWindow')),
			noCost: data.get('noCost') === 'on',
			untracked: data.get('untracked') === 'on'
		};
		// Fail before writing anything when the form-level checks found problems.
		if (Object.keys(errors).length) throw new ValidationError(errors);
		updateItem(getDb(), params.id, input);
		redirect(303, `/inventory/${params.id}?saved=1`);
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
			ITEM_FLASH,
			converted ? now : `${now}. Recount it when you can.`,
			'/inventory'
		);
		redirect(303, `/inventory/${params.id}`);
	}),

	archive: handler('archive', ({ params }) => {
		archiveItem(getDb(), params.id);
		redirect(303, `/inventory/${params.id}`);
	}),

	restore: handler('restore', ({ params }) => {
		restoreItem(getDb(), params.id);
		redirect(303, `/inventory/${params.id}`);
	})
};
