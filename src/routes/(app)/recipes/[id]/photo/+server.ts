import { error } from '@sveltejs/kit';
import { getDb } from '../../../../../lib/server/db';
import { photoResponse } from '../../../../../lib/core/photos';
import { getRecipe } from '../../../../../lib/core/recipes/recipes';
import type { RequestHandler } from './$types';
import { serverFiles } from '../../../../../lib/server/files';

export const GET: RequestHandler = async ({ params }) => {
	const r = await getRecipe(getDb(), params.id);
	if (!r?.photo) error(404, 'No photo');
	return await photoResponse(serverFiles(), r.photo);
};
