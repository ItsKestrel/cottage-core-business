import { error, fail, redirect } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { getDb } from '../../../../../lib/server/db';
import { customers } from '../../../../../lib/core/db/schema';
import { ValidationError } from '../../../../../lib/core/errors';
import { orderFormValues, readOrderForm, toOrderInput } from '../../../../../lib/core/orders/form';
import { getOrder, orderTitle, updateOrder } from '../../../../../lib/core/orders/orders';
import { stepsData } from '../../../../../lib/core/orders/steps-data';
import type { Actions, PageServerLoad } from './$types';
import { runExclusive } from '../../../../../lib/core/db/lock';

const STEPS = ['customer', 'items', 'when', 'review'] as const;

export const load: PageServerLoad = ({ params, url }) =>
	runExclusive(async () => {
		const db = getDb();
		const steps = await stepsData(db, new Date(), params.id);
		const o = await getOrder(db, params.id, steps.today);
		if (!o) error(404, 'Order not found');
		if (o.status === 'cancelled') redirect(303, `/orders/${o.id}`);
		const customer =
			db.select().from(customers).where(eq(customers.id, o.customerId)).get() ?? null;
		const asked = url.searchParams.get('step');
		const step = Math.max(0, STEPS.indexOf(asked as (typeof STEPS)[number]));
		return {
			...steps,
			// The order's tax was settled when it was made: its mode stays, and so does its rate
			// unless a rate is typed for it.
			tax: {
				mode: o.taxMode,
				rateBps: o.taxRateOverrideBps === null ? o.taxRateBps : steps.tax.rateBps
			},
			order: {
				id: o.id,
				title: orderTitle(o),
				locked: o.status === 'picked_up'
			},
			values: orderFormValues(o, customer),
			step
		};
	});

export const actions: Actions = {
	default: async ({ request, params }) => {
		const form = await request.formData();
		return runExclusive(async () => {
			const values = readOrderForm(form);
			try {
				await updateOrder(getDb(), params.id, toOrderInput(values), Date.now());
			} catch (e) {
				if (e instanceof ValidationError) return fail(400, { fields: e.fields });
				throw e;
			}
			redirect(303, `/orders/${params.id}`);
		});
	}
};
