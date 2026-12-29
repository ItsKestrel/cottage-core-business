import { barcodeEndpoint } from '../../../../lib/backend/endpoints';
import { endpointContext } from '../../../../lib/backend/server/event';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = (event) =>
	barcodeEndpoint(endpointContext(event), event.url.searchParams);
