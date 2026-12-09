import type { load as L } from './layout.backend';
import { backendLoad } from '../../lib/backend/client';
import type { LayoutLoad } from './$types';

export const load: LayoutLoad = (e) => {
	// Asked again with the page after a sync, so the device keeps a fresh copy for offline use.
	e.depends('app:sell');
	return backendLoad<typeof L>(e, 'layout:/sell');
};
