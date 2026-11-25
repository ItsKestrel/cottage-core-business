import { error } from '@sveltejs/kit';
import { getDb } from '../../../../../lib/server/db';
import { photoResponse } from '../../../../../lib/server/photos';
import { getRecipe } from '../../../../../lib/server/recipes/recipes';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ params }) => {
	const r = getRecipe(getDb(), params.id);
	if (!r?.photo) error(404, 'No photo');
	return photoResponse(r.photo);
};
