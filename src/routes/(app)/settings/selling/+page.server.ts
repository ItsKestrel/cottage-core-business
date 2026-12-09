import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { runExclusive } from '../../../../lib/core/db/lock';

// Payment types and saved discounts have their own pages now.
export const load: PageServerLoad = () => runExclusive(async () => {
	redirect(308, '/settings/payment-types');
});
