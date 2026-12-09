import type { load as L } from './page.backend';
import { backendLoad } from '../../lib/backend/client';
import type { PageLoad } from './$types';

export const load: PageLoad = (e) => {
	// The device refreshes this after a sync, so prices and stock follow the server.
	e.depends('app:sell');
	return backendLoad<typeof L>(e, 'page:/sell');
};
