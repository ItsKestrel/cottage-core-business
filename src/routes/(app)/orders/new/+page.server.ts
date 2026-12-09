import { fail, redirect } from '@sveltejs/kit';
import { getDb } from '../../../../lib/server/db';
import { ValidationError } from '../../../../lib/core/errors';
import { readOrderForm, toOrderInput } from '../../../../lib/core/orders/form';
import { createOrder } from '../../../../lib/core/orders/orders';
import { stepsData } from '../../../../lib/core/orders/steps-data';
import type { Actions, PageServerLoad } from './$types';
import { runExclusive } from '../../../../lib/core/db/lock';

export const load: PageServerLoad = () =>
	runExclusive(async () => await stepsData(getDb(), new Date()));

export const actions: Actions = {
	default: async ({ request, locals }) => {
		const data = await request.formData();
		return runExclusive(async () => {
			const values = readOrderForm(data);
			let id: string;
			try {
				id = (
					await createOrder(
						getDb(),
						{ ...toOrderInput(values), status: values.status },
						locals.user?.id ?? null,
						Date.now()
					)
				).id;
			} catch (e) {
				if (e instanceof ValidationError) return fail(400, { fields: e.fields });
				throw e;
			}
			redirect(
				303,
				data.get('then') === 'deposit' ? `/orders/${id}?tab=payments` : `/orders/${id}`
			);
		});
	}
};
