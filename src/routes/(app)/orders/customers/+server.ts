import { customersEndpoint } from '../../../../lib/backend/endpoints';
import { endpointContext } from '../../../../lib/backend/server/event';
import type { RequestHandler } from './$types';

/** Past customers for the New order name field. Owner only, as part of (app). */
export const GET: RequestHandler = (event) =>
	customersEndpoint(endpointContext(event), event.url.searchParams);
