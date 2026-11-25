import { fail } from '@sveltejs/kit';
import { getDb } from '../../../../lib/server/db';
import { ValidationError } from '../../../../lib/server/errors';
import {
	addExpenseCategory,
	archiveExpenseCategory,
	listExpenseCategories,
	renameExpenseCategory,
	restoreExpenseCategory
} from '../../../../lib/server/expenses/categories';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = () => {
	const all = listExpenseCategories(getDb(), { includeArchived: true });
	return {
		active: all.filter((c) => !c.archived),
		archived: all.filter((c) => c.archived)
	};
};

/** Wraps an action: validation errors become fail(400, { action, id, fields, values }). */
function handler(action: string, fn: (data: FormData) => void) {
	return async ({ request }: { request: Request }) => {
		const data = await request.formData();
		const values = Object.fromEntries(
			[...data.entries()].filter((e): e is [string, string] => typeof e[1] === 'string')
		);
		try {
			fn(data);
			return { action, ok: true };
		} catch (e) {
			if (e instanceof ValidationError)
				return fail(400, { action, id: values.id ?? null, fields: e.fields, values });
			throw e;
		}
	};
}

const str = (data: FormData, key: string) => {
	const v = data.get(key);
	return typeof v === 'string' ? v : '';
};

export const actions: Actions = {
	add: handler('add', (data) => {
		addExpenseCategory(getDb(), str(data, 'name'));
	}),
	rename: handler('rename', (data) => {
		renameExpenseCategory(getDb(), str(data, 'id'), str(data, 'name'));
	}),
	archive: handler('archive', (data) => {
		archiveExpenseCategory(getDb(), str(data, 'id'));
	}),
	restore: handler('restore', (data) => {
		restoreExpenseCategory(getDb(), str(data, 'id'));
	})
};
