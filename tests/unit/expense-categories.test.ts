import { ValidationError } from '../../src/lib/core/errors';
import {
	addExpenseCategory,
	archiveExpenseCategory,
	categoryForKind,
	listExpenseCategories,
	renameExpenseCategory,
	restoreExpenseCategory
} from '../../src/lib/core/expenses/categories';
import { findOrCreatePayee, listPayees } from '../../src/lib/core/expenses/payees';
import { openTestDb } from './helpers/db';
import type { CoreDb } from '../../src/lib/core/db/types';

async function fieldsOf(fn: () => unknown): Promise<Record<string, string>> {
	try {
		await fn();
	} catch (e) {
		expect(e).toBeInstanceOf(ValidationError);
		return (e as ValidationError).fields;
	}
	return expect.unreachable();
}

async function byName(db: CoreDb, name: string) {
	return (await listExpenseCategories(db, { includeArchived: true })).find((c) => c.name === name)!;
}

it('refuses a duplicate category name ignoring case and spacing', async () => {
	const db = await openTestDb();
	expect(
		(await fieldsOf(async () => await addExpenseCategory(db, ' Mileage & Travel '))).name
	).toBe('A category with this name already exists');
	expect((await fieldsOf(async () => await addExpenseCategory(db, '  '))).name).toBe(
		'Category name must be 1 to 40 characters'
	);
	const added = await addExpenseCategory(db, ' Gifts ');
	expect(added.name).toBe('Gifts');
	expect((await listExpenseCategories(db)).at(-1)!.name).toBe('Gifts');
});

it('renames a category', async () => {
	const db = await openTestDb();
	await renameExpenseCategory(db, (await byName(db, 'Other')).id, 'Misc');
	expect((await listExpenseCategories(db)).map((c) => c.name)).toContain('Misc');
	expect(
		(
			await fieldsOf(
				async () => await renameExpenseCategory(db, (await byName(db, 'Misc')).id, 'marketing')
			)
		).name
	).toBe('A category with this name already exists');
});

it('will not archive a system category', async () => {
	const db = await openTestDb();
	expect(
		(
			await fieldsOf(
				async () => await archiveExpenseCategory(db, (await byName(db, 'Ingredients')).id)
			)
		).category
	).toBe("This category is used for stock purchases and can't be archived");
});

it('archives and restores a category', async () => {
	const db = await openTestDb();
	const m = await byName(db, 'Marketing');
	await archiveExpenseCategory(db, m.id);
	expect((await listExpenseCategories(db)).map((c) => c.name)).not.toContain('Marketing');
	expect((await byName(db, 'Marketing')).archived).toBe(true);
	await restoreExpenseCategory(db, m.id);
	expect((await listExpenseCategories(db)).map((c) => c.name)).toContain('Marketing');
});

it('finds the system category for a kind, even after a rename', async () => {
	const db = await openTestDb();
	expect((await categoryForKind(db, 'packaging')).name).toBe('Packaging');
	await renameExpenseCategory(db, (await categoryForKind(db, 'packaging')).id, 'Boxes & bags');
	expect((await categoryForKind(db, 'packaging')).name).toBe('Boxes & bags');
});

it('remembers payees by name key', async () => {
	const db = await openTestDb();
	const a = await findOrCreatePayee(db, 'Costco');
	const b = await findOrCreatePayee(db, ' costco ');
	expect(b.id).toBe(a.id);
	expect(b.name).toBe('Costco');
	await findOrCreatePayee(db, 'Amazon');
	expect((await listPayees(db)).map((p) => p.name)).toEqual(['Amazon', 'Costco']);
	expect((await fieldsOf(async () => await findOrCreatePayee(db, ''))).payee).toBe(
		'Enter who was paid'
	);
	expect((await fieldsOf(async () => await findOrCreatePayee(db, 'x'.repeat(61)))).payee).toBe(
		'Enter who was paid'
	);
});
