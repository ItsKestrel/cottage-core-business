import { error } from '@sveltejs/kit';
import { photoEndpoint } from '../../../../../lib/backend/endpoints';
import { endpointContext } from '../../../../../lib/backend/server/event';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async (event) =>
	(await photoEndpoint(endpointContext(event), 'recipe', event.params.id)) ??
	error(404, 'No photo');
