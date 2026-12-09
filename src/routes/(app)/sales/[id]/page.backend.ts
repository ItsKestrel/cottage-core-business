import { redirect } from '@sveltejs/kit';
import type { BackendEvent } from '../../../../lib/backend/types';

export const load = ({ params }: BackendEvent) => {
	redirect(308, `/reports/sales/booth/${encodeURIComponent(params.id)}`);
};
