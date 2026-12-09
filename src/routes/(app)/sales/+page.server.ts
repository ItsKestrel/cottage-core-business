import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The old day list is now Booth sales; a date carries over as that day's period. */
export const load: PageServerLoad = ({ url }) => {
	const date = url.searchParams.get('date') ?? '';
	redirect(308, DATE.test(date) ? `/reports/sales/booth?p=day&d=${date}` : '/reports/sales/booth');
};
