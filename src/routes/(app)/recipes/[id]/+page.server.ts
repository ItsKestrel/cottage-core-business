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
import { shortWarningTag } from '../../../../lib/recipe-tags';
import type { Actions, PageServerLoad } from './$types';

const NO_COST = 'No cost yet';
const listFormat = new Intl.ListFormat('en-US', { type: 'conjunction' });
const perText = (per: 'batch' | 'item') => (per === 'item' ? 'per item' : 'per batch');

export const load: PageServerLoad = ({ params, url }) => {
	const db = getDb();
	const r = getRecipe(db, params.id);
	if (!r) error(404, 'Recipe not found');
	const s = getSettings(db);
	const currency = s?.currency ?? 'USD';
	const money = (cents: number) => formatMoney(Math.round(cents), currency, 'en-US');

	type ItemRow = {
		name: string;
		amountText: string;
		costText: string;
		archived: boolean;
		/** Short tags after the name: the line's own conversion warning, or its item being short. */
		warnings: string[];
	};
	const containers = r.containers.map((c) => ({
		label: `${c.number}: ${c.name}`,
		number: c.number,
		name: c.name,
		lines: [] as ItemRow[]
	}));
	const byContainer = new Map(r.containers.map((c, i) => [c.id, containers[i]]));
	const duringBaking: ItemRow[] = [];
	const packaging: (ItemRow & { perText: string })[] = [];
	const extras: { description: string; perText: string; costText: string }[] = [];
	// List view: every ingredient in saved order, with the container it goes in.
	const ingredients: (ItemRow & {
		containerNumber: number | null;
		containerName: string | null;
	})[] = [];
	const ctrById = new Map(r.containers.map((c) => [c.id, c]));
	const missing: string[] = [];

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
			archived: l.itemArchived,
			warnings: [
				...(l.warning ? [{ kind: 'conversion' as const, message: l.warning }] : []),
				...r.warnings.filter((w) => w.kind === 'short' && w.itemId === l.itemId)
			].map((w) => shortWarningTag(w, l.itemName))
		};
		if (row.costText === NO_COST && !missing.includes(row.name)) missing.push(row.name);
		if (l.kind === 'packaging') {
			packaging.push({ ...row, perText: perText(l.per) });
			return;
		}
		((l.containerId && byContainer.get(l.containerId)?.lines) || duringBaking).push(row);
		const c = l.containerId ? ctrById.get(l.containerId) : undefined;
		ingredients.push({
			...row,
			containerNumber: c?.number ?? null,
			containerName: c?.name ?? null
		});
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
		ingredients,
		containers,
		duringBaking,
		packaging,
		extras,
		batchText: money(r.cost.batchCents),
		perItemText: money(r.cost.perItemCents),
		costIncomplete: r.cost.missingCost,
		costIncompleteText: r.cost.missingCost
			? missing.length
				? `Cost incomplete - ${listFormat.format(missing)} can't be costed yet`
				: "Cost incomplete - some lines can't be costed yet"
			: null,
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
