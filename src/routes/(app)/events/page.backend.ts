import { redirect } from '@sveltejs/kit';

/** Events live in the Calendar now. */
export const load = () => redirect(308, '/calendar?show=events');
