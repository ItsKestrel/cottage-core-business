import { fail, type ActionFailure } from '@sveltejs/kit';
import { ValidationError } from '../core/errors';
import type { BackendEvent } from './types';

/** A list or edit form's failed save: the fields' messages and what was typed, to put back. */
export type HandlerFailure<N extends string> = {
	action: N;
	id: string | null;
	fields: Record<string, string>;
	values: Record<string, string>;
};

/** Wraps an action: validation errors become fail(400, { action, id, fields, values }). */
export function handler<N extends string>(
	action: N,
	fn: (data: FormData, e: BackendEvent) => unknown | Promise<unknown>
): (
	e: BackendEvent & { formData: FormData }
) => Promise<{ action: N; ok: true } | ActionFailure<HandlerFailure<N>>> {
	return async (e) => {
		const data = e.formData;
		const values = Object.fromEntries(
			[...data.entries()].filter((x): x is [string, string] => typeof x[1] === 'string')
		);
		try {
			await fn(data, e);
			return { action, ok: true as const };
		} catch (err) {
			if (err instanceof ValidationError)
				return fail(400, { action, id: values.id ?? null, fields: err.fields, values });
			throw err;
		}
	};
}

/** A text field's value, or '' when missing. */
export const str = (data: FormData, key: string) => {
	const v = data.get(key);
	return typeof v === 'string' ? v : '';
};

/** A move button's direction: "up" is -1, anything else 1. */
export const dir = (data: FormData): -1 | 1 => (str(data, 'dir') === 'up' ? -1 : 1);
