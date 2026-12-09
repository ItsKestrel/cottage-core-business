import { redirect } from '@sveltejs/kit';

// Payment types and saved discounts have their own pages now.
export const load = () => {
	redirect(308, '/settings/payment-types');
};
