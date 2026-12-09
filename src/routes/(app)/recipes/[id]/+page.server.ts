import { error, fail } from '@sveltejs/kit';
import { getDb } from '../../../../lib/server/db';
import { ValidationError } from '../../../../lib/core/errors';
import { readPhotoUpload, removePhoto, savePhoto } from '../../../../lib/core/photos';
import {
	archiveRecipe,
	getRecipe,
	restoreRecipe,
	setRecipePhoto
} from '../../../../lib/core/recipes/recipes';
import { getSettings } from '../../../../lib/core/settings';
import { formatMoney } from '../../../../lib/money';
import { outlinePreview, recipeOutline } from '../../../../lib/core/recipes/outline';
import type { Actions, PageServerLoad } from './$types';
import { serverFiles } from '../../../../lib/server/files';
import { runExclusive } from '../../../../lib/core/db/lock';

const listFormat = new Intl.ListFormat('en-US', { type: 'conjunction' });
const perText = (per: 'batch' | 'item') => (per === 'item' ? 'per item' : 'per batch');

export const load: PageServerLoad = ({ params, url }) =>
	runExclusive(async () => {
		const db = getDb();
		const r = await getRecipe(db, params.id);
		if (!r) error(404, 'Recipe not found');
		const s = await getSettings(db);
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
		const outline = await recipeOutline(db, params.id, 1);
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
	});

export const actions: Actions = {
	photo: async ({ request, params }) => {
		const form = await request.formData();
		return runExclusive(async () => {
			const db = getDb();
			const r = await getRecipe(db, params.id);
			if (!r) error(404, 'Recipe not found');
			try {
				const file = await savePhoto(
					serverFiles(),
					'recipe',
					params.id,
					await readPhotoUpload(form)
				);
				await setRecipePhoto(db, params.id, file);
			} catch (e) {
				if (e instanceof ValidationError) return fail(400, { photoError: e.fields.photo });
				throw e;
			}
			return { photoSaved: true };
		});
	},
	removePhoto: ({ params }) =>
		runExclusive(async () => {
			const db = getDb();
			const r = await getRecipe(db, params.id);
			if (!r) error(404, 'Recipe not found');
			if (r.photo) await removePhoto(serverFiles(), r.photo);
			await setRecipePhoto(db, params.id, null);
			return { photoRemoved: true };
		}),
	archive: ({ params }) =>
		runExclusive(async () => {
			if (!(await getRecipe(getDb(), params.id))) error(404, 'Recipe not found');
			await archiveRecipe(getDb(), params.id);
			return { ok: true };
		}),
	restore: ({ params }) =>
		runExclusive(async () => {
			if (!(await getRecipe(getDb(), params.id))) error(404, 'Recipe not found');
			await restoreRecipe(getDb(), params.id);
			return { ok: true };
		})
};
