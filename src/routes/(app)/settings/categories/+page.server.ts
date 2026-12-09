import { getDb } from '../../../../lib/server/db';
import { handler, str } from '../../../../lib/server/form-action';
import {
	addExpenseCategory,
	archiveExpenseCategory,
	listExpenseCategories,
	renameExpenseCategory,
	restoreExpenseCategory
} from '../../../../lib/core/expenses/categories';
import type { Actions, PageServerLoad } from './$types';
import { runExclusive } from '../../../../lib/core/db/lock';

export const load: PageServerLoad = ({ url }) =>
	runExclusive(async () => {
		const all = (await listExpenseCategories(getDb(), { includeArchived: true })).map((c) => ({
			id: c.id,
			name: c.name,
			detail: c.systemKind ? 'used for stock purchases' : '',
			canArchive: !c.systemKind,
			archived: c.archived
		}));
		const items = all.filter((c) => !c.archived);
		const want = url.searchParams.get('item');
		return {
			items,
			archived: all.filter((c) => c.archived),
			selected: items.find((c) => c.id === want)?.id ?? null,
			adding: url.searchParams.get('add') === '1'
		};
	});

export const actions: Actions = {
	add: handler('add', async (data) => {
		await addExpenseCategory(getDb(), str(data, 'name'));
	}),
	rename: handler('rename', async (data) => {
		await renameExpenseCategory(getDb(), str(data, 'id'), str(data, 'name'));
	}),
	archive: handler('archive', async (data) => {
		await archiveExpenseCategory(getDb(), str(data, 'id'));
	}),
	restore: handler('restore', async (data) => {
		await restoreExpenseCategory(getDb(), str(data, 'id'));
	})
};
