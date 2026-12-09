import { error } from '@sveltejs/kit';
import { getDb } from '../../../../lib/server/db';
import { photoResponse } from '../../../../lib/core/photos';
import { getRecipe } from '../../../../lib/core/recipes/recipes';
import type { RequestHandler } from './$types';
import { serverFiles } from '../../../../lib/server/files';
import { runExclusive } from '../../../../lib/core/db/lock';

// Make pages' own copy of the recipe photo: the baking area, so it never counts as app activity.
export const GET: RequestHandler = ({ params }) =>
	runExclusive(async () => {
		const r = await getRecipe(getDb(), params.recipeId);
		if (!r?.photo) error(404, 'No photo');
		return await photoResponse(serverFiles(), r.photo);
	});
