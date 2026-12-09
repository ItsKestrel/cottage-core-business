import { fail } from '@sveltejs/kit';
import { ValidationError } from '../core/errors';
import { runExclusive } from '../core/db/lock';

/** Wraps an action: validation errors become fail(400, { action, id, fields, values }). */
export function handler(action: string, fn: (data: FormData) => void | Promise<void>) {
	return async ({ request }: { request: Request }) => {
		const data = await request.formData();
		return runExclusive(async () => {
			const values = Object.fromEntries(
				[...data.entries()].filter((e): e is [string, string] => typeof e[1] === 'string')
			);
			try {
				await fn(data);
				return { action, ok: true };
			} catch (e) {
				if (e instanceof ValidationError)
					return fail(400, { action, id: values.id ?? null, fields: e.fields, values });
				throw e;
			}
		});
	};
}

/** A text field's value, or '' when missing. */
export const str = (data: FormData, key: string) => {
	const v = data.get(key);
	return typeof v === 'string' ? v : '';
};

/** A move button's direction: "up" is -1, anything else 1. */
export const dir = (data: FormData): -1 | 1 => (str(data, 'dir') === 'up' ? -1 : 1);
