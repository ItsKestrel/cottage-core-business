import type { load as L } from './layout.backend';
import { backendLoad } from '../../lib/backend/client';
import type { LayoutLoad } from './$types';

export const load: LayoutLoad = (e) => backendLoad<typeof L>(e, 'layout:/(app)');
