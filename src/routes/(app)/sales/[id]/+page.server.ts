import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { runExclusive } from '../../../../lib/core/db/lock';

export const load: PageServerLoad = ({ params }) => runExclusive(async () => {
	redirect(308, `/reports/sales/booth/${encodeURIComponent(params.id)}`);
});
