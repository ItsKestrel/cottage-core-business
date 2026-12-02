import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';

/** Events live in the Calendar now. */
export const load: PageServerLoad = () => redirect(308, '/calendar?show=events');
