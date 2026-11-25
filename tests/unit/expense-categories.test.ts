import { openDb } from '../../src/lib/server/db';
import { ValidationError } from '../../src/lib/server/errors';
import {
	addExpenseCategory,
	archiveExpenseCategory,
	categoryForKind,
	listExpenseCategories,
	renameExpenseCategory,
	restoreExpenseCategory
} from '../../src/lib/server/expenses/categories';
import { findOrCreatePayee, listPayees } from '../../src/lib/server/expenses/payees';

function fieldsOf(fn: () => unknown): Record<string, string> {
	try {
		fn();
	} catch (e) {
		expect(e).toBeInstanceOf(ValidationError);
		return (e as ValidationError).fields;
	}
	return expect.unreachable();
}

function byName(db: ReturnType<typeof openDb>, name: string) {
	return listExpenseCategories(db, { includeArchived: true }).find((c) => c.name === name)!;
}

it('refuses a duplicate category name ignoring case and spacing', () => {
	const db = openDb(':memory:');
	expect(fieldsOf(() => addExpenseCategory(db, ' Mileage & Travel ')).name).toBe(
		'A category with this name already exists'
	);
	expect(fieldsOf(() => addExpenseCategory(db, '  ')).name).toBe(
		'Category name must be 1 to 40 characters'
	);
	const added = addExpenseCategory(db, ' Gifts ');
	expect(added.name).toBe('Gifts');
	expect(listExpenseCategories(db).at(-1)!.name).toBe('Gifts');
});

it('renames a category', () => {
	const db = openDb(':memory:');
	renameExpenseCategory(db, byName(db, 'Other').id, 'Misc');
	expect(listExpenseCategories(db).map((c) => c.name)).toContain('Misc');
	expect(fieldsOf(() => renameExpenseCategory(db, byName(db, 'Misc').id, 'marketing')).name).toBe(
		'A category with this name already exists'
	);
});

it('will not archive a system category', () => {
	const db = openDb(':memory:');
	expect(fieldsOf(() => archiveExpenseCategory(db, byName(db, 'Ingredients').id)).category).toBe(
		"This category is used for stock purchases and can't be archived"
	);
});

it('archives and restores a category', () => {
	const db = openDb(':memory:');
	const m = byName(db, 'Marketing');
	archiveExpenseCategory(db, m.id);
	expect(listExpenseCategories(db).map((c) => c.name)).not.toContain('Marketing');
	expect(byName(db, 'Marketing').archived).toBe(true);
	restoreExpenseCategory(db, m.id);
	expect(listExpenseCategories(db).map((c) => c.name)).toContain('Marketing');
});

it('finds the system category for a kind, even after a rename', () => {
	const db = openDb(':memory:');
	expect(categoryForKind(db, 'packaging').name).toBe('Packaging');
	renameExpenseCategory(db, categoryForKind(db, 'packaging').id, 'Boxes & bags');
	expect(categoryForKind(db, 'packaging').name).toBe('Boxes & bags');
});

it('remembers payees by name key', () => {
	const db = openDb(':memory:');
	const a = findOrCreatePayee(db, 'Costco');
	const b = findOrCreatePayee(db, ' costco ');
	expect(b.id).toBe(a.id);
	expect(b.name).toBe('Costco');
	findOrCreatePayee(db, 'Amazon');
	expect(listPayees(db).map((p) => p.name)).toEqual(['Amazon', 'Costco']);
	expect(fieldsOf(() => findOrCreatePayee(db, '')).payee).toBe('Enter who was paid');
	expect(fieldsOf(() => findOrCreatePayee(db, 'x'.repeat(61))).payee).toBe('Enter who was paid');
});
