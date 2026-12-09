import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { runExclusive } from '../../../lib/core/db/lock';

/** Events live in the Calendar now. */
export const load: PageServerLoad = () => runExclusive(async () => redirect(308, '/calendar?show=events'));
