import { error } from '@sveltejs/kit';
import { getDb } from '../../../../lib/server/db';
import { photoResponse } from '../../../../lib/server/photos';
import { getRecipe } from '../../../../lib/server/recipes/recipes';
import type { RequestHandler } from './$types';

// The baking view's own copy of the recipe photo: the baking area, so it never counts as app activity.
export const GET: RequestHandler = ({ params }) => {
	const r = getRecipe(getDb(), params.id);
	if (!r?.photo) error(404, 'No photo');
	return photoResponse(r.photo);
};
