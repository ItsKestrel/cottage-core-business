import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';

// Payment types and saved discounts have their own pages now.
export const load: PageServerLoad = () => {
	redirect(308, '/settings/payment-types');
};
