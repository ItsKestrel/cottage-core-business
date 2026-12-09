import { handler, str } from '../../../../lib/backend/action';
import {
	addExpenseCategory,
	archiveExpenseCategory,
	listExpenseCategories,
	renameExpenseCategory,
	restoreExpenseCategory
} from '../../../../lib/core/expenses/categories';
import type { BackendActions, BackendEvent } from '../../../../lib/backend/types';

export const load = async ({ db, url }: BackendEvent) => {
	const all = (await listExpenseCategories(db, { includeArchived: true })).map((c) => ({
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
};

export const actions = {
	add: handler('add', async (data, { db }) => {
		await addExpenseCategory(db, str(data, 'name'));
	}),
	rename: handler('rename', async (data, { db }) => {
		await renameExpenseCategory(db, str(data, 'id'), str(data, 'name'));
	}),
	archive: handler('archive', async (data, { db }) => {
		await archiveExpenseCategory(db, str(data, 'id'));
	}),
	restore: handler('restore', async (data, { db }) => {
		await restoreExpenseCategory(db, str(data, 'id'));
	})
} satisfies BackendActions;
