import { getDb } from '../../../../lib/server/db';
import { handler, str } from '../../../../lib/server/form-action';
import {
	addExpenseCategory,
	archiveExpenseCategory,
	listExpenseCategories,
	renameExpenseCategory,
	restoreExpenseCategory
} from '../../../../lib/server/expenses/categories';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ url }) => {
	const all = listExpenseCategories(getDb(), { includeArchived: true }).map((c) => ({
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
