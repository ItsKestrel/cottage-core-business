import type { load as L } from './page.backend';
import { backendLoad } from '../../../../../../lib/backend/client';
import type { PageLoad } from './$types';

export const load: PageLoad = (e) =>
	backendLoad<typeof L>(e, 'page:/(app)/reports/sales/booth/[id]');
