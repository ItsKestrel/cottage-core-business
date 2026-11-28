import { fail, redirect } from '@sveltejs/kit';
import { getDb } from '../../../../lib/server/db';
import { ValidationError } from '../../../../lib/server/errors';
import { readOrderForm, toOrderInput } from '../../../../lib/server/orders/form';
import { createOrder } from '../../../../lib/server/orders/orders';
import { stepsData } from '../../../../lib/server/orders/steps-data';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = () => stepsData(getDb(), new Date());

export const actions: Actions = {
	default: async ({ request, locals }) => {
		const data = await request.formData();
		const values = readOrderForm(data);
		let id: string;
		try {
			id = createOrder(
				getDb(),
				{ ...toOrderInput(values), status: values.status },
				locals.user?.id ?? null,
				Date.now()
			).id;
		} catch (e) {
			if (e instanceof ValidationError) return fail(400, { fields: e.fields });
			throw e;
		}
		redirect(303, data.get('then') === 'deposit' ? `/orders/${id}?tab=payments` : `/orders/${id}`);
	}
};
