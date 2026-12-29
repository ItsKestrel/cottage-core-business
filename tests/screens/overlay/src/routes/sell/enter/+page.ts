import { redirect } from '@sveltejs/kit';
import { session } from '../../../lib/local/session';

/** Where a visit to Checkout goes first; a link preload never follows the redirect here. */
export const load = async () => {
	await session.enter();
	redirect(303, '/sell');
};
