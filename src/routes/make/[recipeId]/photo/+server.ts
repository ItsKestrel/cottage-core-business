import { error } from '@sveltejs/kit';
import { photoEndpoint } from '../../../../lib/backend/endpoints';
import { endpointContext } from '../../../../lib/backend/server/event';
import type { RequestHandler } from './$types';

// Make pages' own copy of the recipe photo: the baking area, so it never counts as app activity.
export const GET: RequestHandler = async (event) =>
	(await photoEndpoint(endpointContext(event), 'recipe', event.params.recipeId)) ??
	error(404, 'No photo');
