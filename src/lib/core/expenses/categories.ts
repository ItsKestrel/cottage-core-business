import { and, asc, eq, isNull } from 'drizzle-orm';
import type { CoreDb } from '../db/types';
import { expenseCategories } from '../db/schema';
import { ValidationError } from '../errors';
import { nameKey, type BoughtKind } from '../inventory/items';
import { clock, newId } from '../action-scope';

export type ExpenseCategory = {
	id: string;
	name: string;
	systemKind: BoughtKind | null;
	archived: boolean;
};

const NAME_ERROR = 'Category name must be 1 to 40 characters';
const DUPLICATE_ERROR = 'A category with this name already exists';

type Row = typeof expenseCategories.$inferSelect;

function toCategory(row: Row): ExpenseCategory {
	return {
		id: row.id,
		name: row.name,
		systemKind: row.systemKind,
		archived: row.archivedAt !== null
	};
}

async function getRow(db: CoreDb, id: string): Promise<Row> {
	const row = await db.select().from(expenseCategories).where(eq(expenseCategories.id, id)).get();
	if (!row) throw new ValidationError({ category: 'Category not found' });
	return row;
}

async function checkName(
	db: CoreDb,
	raw: string,
	selfId: string | null
): Promise<{ name: string; key: string }> {
	const name = raw.trim().replace(/\s+/g, ' ');
	if (name.length < 1 || name.length > 40) throw new ValidationError({ name: NAME_ERROR });
	const key = nameKey(name);
	const clash = await db
		.select({ id: expenseCategories.id })
		.from(expenseCategories)
		.where(eq(expenseCategories.nameKey, key))
		.get();
	if (clash && clash.id !== selfId) throw new ValidationError({ name: DUPLICATE_ERROR });
	return { name, key };
}

export async function listExpenseCategories(
	db: CoreDb,
	opts: { includeArchived?: boolean } = {}
): Promise<ExpenseCategory[]> {
	const rows = await db
		.select()
		.from(expenseCategories)
		.where(opts.includeArchived ? undefined : isNull(expenseCategories.archivedAt))
		.orderBy(asc(expenseCategories.sortOrder), asc(expenseCategories.name))
		.all();
	return rows.map(toCategory);
}

export async function addExpenseCategory(db: CoreDb, name: string): Promise<ExpenseCategory> {
	const { name: clean, key } = await checkName(db, name, null);
	const last = (
		await db
			.select({ sortOrder: expenseCategories.sortOrder })
			.from(expenseCategories)
			.orderBy(asc(expenseCategories.sortOrder))
			.all()
	).at(-1);
	const id = newId('expense-category', key);
	await db
		.insert(expenseCategories)
		.values({
			id,
			name: clean,
			nameKey: key,
			sortOrder: (last?.sortOrder ?? 0) + 1,
			createdAt: clock()
		})
		.run();
	return toCategory(await getRow(db, id));
}

export async function renameExpenseCategory(
	db: CoreDb,
	id: string,
	name: string
): Promise<ExpenseCategory> {
	await getRow(db, id);
	const { name: clean, key } = await checkName(db, name, id);
	await db
		.update(expenseCategories)
		.set({ name: clean, nameKey: key })
		.where(eq(expenseCategories.id, id))
		.run();
	return toCategory(await getRow(db, id));
}

export async function archiveExpenseCategory(db: CoreDb, id: string): Promise<void> {
	const row = await getRow(db, id);
	if (row.systemKind) {
		throw new ValidationError({
			category: "This category is used for stock purchases and can't be archived"
		});
	}
	await db
		.update(expenseCategories)
		.set({ archivedAt: clock() })
		.where(and(eq(expenseCategories.id, id), isNull(expenseCategories.archivedAt)))
		.run();
}

export async function restoreExpenseCategory(db: CoreDb, id: string): Promise<void> {
	await getRow(db, id);
	await db
		.update(expenseCategories)
		.set({ archivedAt: null })
		.where(eq(expenseCategories.id, id))
		.run();
}

/** The system category that stock purchases of this kind are filed under. */
export async function categoryForKind(db: CoreDb, kind: BoughtKind): Promise<ExpenseCategory> {
	const row = await db
		.select()
		.from(expenseCategories)
		.where(eq(expenseCategories.systemKind, kind))
		.get();
	if (!row) throw new Error(`No expense category for kind ${kind}`);
	return toCategory(row);
}
