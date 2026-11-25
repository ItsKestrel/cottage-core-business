import { error, fail } from '@sveltejs/kit';
import { getDb } from '../../../../lib/server/db';
import { ValidationError } from '../../../../lib/server/errors';
import { readPhotoUpload, removePhoto, savePhoto } from '../../../../lib/server/photos';
import {
	archiveRecipe,
	getRecipe,
	restoreRecipe,
	setRecipePhoto
} from '../../../../lib/server/recipes/recipes';
import { getSettings } from '../../../../lib/server/settings';
import { isLowMargin, marginOf } from '../../../../lib/recipe-cost';
import { formatMoney } from '../../../../lib/money';
import type { Actions, PageServerLoad } from './$types';

const NO_COST = 'No cost yet';
const perText = (per: 'batch' | 'item') => (per === 'item' ? 'per item' : 'per batch');

export const load: PageServerLoad = ({ params, url }) => {
	const db = getDb();
	const r = getRecipe(db, params.id);
	if (!r) error(404, 'Recipe not found');
	const s = getSettings(db);
	const currency = s?.currency ?? 'USD';
	const money = (cents: number) => formatMoney(Math.round(cents), currency, 'en-US');

	type ItemRow = { name: string; amountText: string; costText: string; archived: boolean };
	const containers = r.containers.map((c) => ({
		label: `${c.number}: ${c.name}`,
		lines: [] as ItemRow[]
	}));
	const byContainer = new Map(r.containers.map((c, i) => [c.id, containers[i]]));
	const duringBaking: ItemRow[] = [];
	const packaging: (ItemRow & { perText: string })[] = [];
	const extras: { description: string; perText: string; costText: string }[] = [];

	r.lines.forEach((l, i) => {
		const cents = r.cost.lineCents[i];
		if (l.kind === 'extra') {
			extras.push({ description: l.description, perText: perText(l.per), costText: money(cents) });
			return;
		}
		const row: ItemRow = {
			name: l.itemName,
			amountText: l.amountText,
			costText: l.hasCost && l.qtyBase !== null ? money(cents) : NO_COST,
			archived: l.itemArchived
		};
		if (l.kind === 'packaging') packaging.push({ ...row, perText: perText(l.per) });
		else ((l.containerId && byContainer.get(l.containerId)?.lines) || duringBaking).push(row);
	});

	const p = r.product;
	const margin = p ? marginOf(p.priceCents, r.cost.perItemCents) : null;
	return {
		recipe: {
			id: r.id,
			name: r.name,
			yieldCount: r.yieldCount,
			archived: r.archived,
			hasPhoto: r.photo !== null,
			notes: r.notes,
			steps: r.steps
		},
		containers,
		duringBaking,
		packaging,
		extras,
		batchText: money(r.cost.batchCents),
		perItemText: money(r.cost.perItemCents),
		costIncomplete: r.cost.missingCost,
		product:
			p && margin
				? {
						id: p.id,
						name: p.name,
						archived: p.archived,
						priceText: money(p.priceCents),
						marginText: r.cost.missingCost ? null : money(margin.marginCents),
						marginPercentText:
							r.cost.missingCost || margin.marginPercent === null
								? null
								: `${Math.round(margin.marginPercent)}%`,
						lowMargin: isLowMargin(p.priceCents, r.cost, s?.marginWarningPercent ?? 30)
					}
				: null,
		warnings: r.warnings,
		saved: url.searchParams.get('saved') === '1'
	};
};

export const actions: Actions = {
	photo: async ({ request, params }) => {
		const db = getDb();
		const r = getRecipe(db, params.id);
		if (!r) error(404, 'Recipe not found');
		try {
			const file = savePhoto('recipe', params.id, await readPhotoUpload(await request.formData()));
			setRecipePhoto(db, params.id, file);
		} catch (e) {
			if (e instanceof ValidationError) return fail(400, { photoError: e.fields.photo });
			throw e;
		}
		return { photoSaved: true };
	},
	removePhoto: ({ params }) => {
		const db = getDb();
		const r = getRecipe(db, params.id);
		if (!r) error(404, 'Recipe not found');
		if (r.photo) removePhoto(r.photo);
		setRecipePhoto(db, params.id, null);
		return { photoRemoved: true };
	},
	archive: ({ params }) => {
		if (!getRecipe(getDb(), params.id)) error(404, 'Recipe not found');
		archiveRecipe(getDb(), params.id);
		return { ok: true };
	},
	restore: ({ params }) => {
		if (!getRecipe(getDb(), params.id)) error(404, 'Recipe not found');
		restoreRecipe(getDb(), params.id);
		return { ok: true };
	}
};
