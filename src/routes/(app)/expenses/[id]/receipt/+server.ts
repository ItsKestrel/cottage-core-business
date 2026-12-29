import { error } from '@sveltejs/kit';
import { receiptEndpoint } from '../../../../../lib/backend/endpoints';
import { endpointContext } from '../../../../../lib/backend/server/event';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async (event) =>
	(await receiptEndpoint(endpointContext(event), event.params.id)) ?? error(404, 'No receipt');
