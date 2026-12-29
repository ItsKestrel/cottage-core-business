import { error } from '@sveltejs/kit';
import { exportEndpoint } from '../../../../../lib/backend/endpoints';
import { endpointContext } from '../../../../../lib/backend/server/event';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async (event) =>
	(await exportEndpoint(endpointContext(event), event.params.kind, event.url.searchParams)) ??
	error(404, 'Not found');
