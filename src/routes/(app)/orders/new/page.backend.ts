import { fail, redirect } from '@sveltejs/kit';
import { ValidationError } from '../../../../lib/core/errors';
import { readOrderForm, toOrderInput } from '../../../../lib/core/orders/form';
import { createOrder } from '../../../../lib/core/orders/orders';
import { stepsData } from '../../../../lib/core/orders/steps-data';
import type { BackendActions, BackendEvent } from '../../../../lib/backend/types';
import { clock } from '../../../../lib/core/action-scope';

export const load = async ({ db }: BackendEvent) => await stepsData(db, new Date(clock()));

export const actions = {
	default: async ({ db, user, formData: data }) => {
		const values = readOrderForm(data);
		let id: string;
		try {
			id = (
				await createOrder(
					db,
					{ ...toOrderInput(values), status: values.status },
					user?.id ?? null,
					clock()
				)
			).id;
		} catch (e) {
			if (e instanceof ValidationError) return fail(400, { fields: e.fields });
			throw e;
		}
		redirect(303, data.get('then') === 'deposit' ? `/orders/${id}?tab=payments` : `/orders/${id}`);
	}
} satisfies BackendActions;
