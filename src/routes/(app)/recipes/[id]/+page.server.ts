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
import { formatMoney } from '../../../../lib/money';
import { outlinePreview, recipeOutline } from '../../../../lib/server/recipes/outline';
import type { Actions, PageServerLoad } from './$types';

const listFormat = new Intl.ListFormat('en-US', { type: 'conjunction' });
const perText = (per: 'batch' | 'item') => (per === 'item' ? 'per item' : 'per batch');

export const load: PageServerLoad = ({ params, url }) => {
	const db = getDb();
	const r = getRecipe(db, params.id);
	if (!r) error(404, 'Recipe not found');
	const s = getSettings(db);
	const currency = s?.currency ?? 'USD';
	const money = (cents: number) => formatMoney(Math.round(cents), currency, 'en-US');

	const extras: { description: string; perText: string; costText: string }[] = [];
	const missing: string[] = [];
	r.lines.forEach((l, i) => {
		if (l.kind === 'extra') {
			extras.push({
				description: l.description,
				perText: perText(l.per),
				costText: money(r.cost.lineCents[i])
			});
		} else if (!(l.hasCost && l.qtyBase !== null) && !missing.includes(l.itemName))
			missing.push(l.itemName);
	});

	// The card shows the recipe at 1 batch, stage by stage; no money per row.
	const outline = recipeOutline(db, params.id, 1);
	return {
		recipe: {
			id: r.id,
			name: r.name,
			yieldCount: r.yieldCount,
			archived: r.archived,
			hasPhoto: r.photo !== null,
			category: r.category,
			notes: r.notes
		},
		stages: outline ? outlinePreview(outline.blocks) : [],
		extras,
		batchText: money(r.cost.batchCents),
		perItemText: money(r.cost.perItemCents),
		costIncompleteText: r.cost.missingCost
			? missing.length
				? `Cost incomplete - ${listFormat.format(missing)} can't be costed yet`
				: "Cost incomplete - some lines can't be costed yet"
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
