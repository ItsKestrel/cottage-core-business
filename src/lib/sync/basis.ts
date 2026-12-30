// What an add was worked out from: the recipe, contents or prices as they were on the device. They
// may have changed here since, so they're put back for as long as the action runs.
import { eq, inArray, or, sql } from 'drizzle-orm';
import type { SQLiteTable } from 'drizzle-orm/sqlite-core';
import type { CoreDb } from '../core/db/types';
import {
	items,
	productLines,
	products,
	recipeContainers,
	recipeLines,
	recipes,
	recipeStages,
	recipeSteps,
	settings
} from '../core/db/schema';
import { ValidationError } from '../core/errors';
import { producingStage } from '../core/recipes/links';
import { unrecorded } from './tables';
import type { Basis, BasisSpec } from './types';

type Row = Record<string, unknown>;

/** A recipe's own tables, a row before the rows that name it. */
const RECIPE_TABLES = {
	recipe_stages: recipeStages,
	recipe_containers: recipeContainers,
	recipe_lines: recipeLines,
	recipe_steps: recipeSteps
} as const;
const RECIPE_NAMES = Object.keys(RECIPE_TABLES) as (keyof typeof RECIPE_TABLES)[];

const ids = (rows: Row[] | undefined): string[] => (rows ?? []).map((r) => String(r.id));

/** The recipes and every recipe they link to, at any depth. */
async function withLinked(db: CoreDb, start: string[]): Promise<string[]> {
	const seen = new Set<string>();
	const todo = [...start];
	while (todo.length) {
		const id = todo.pop()!;
		if (seen.has(id)) continue;
		seen.add(id);
		for (const l of await db.select().from(recipeLines).where(eq(recipeLines.recipeId, id)).all()) {
			const p = l.itemId ? await producingStage(db, l.itemId) : null;
			if (p) todo.push(p.recipeId);
		}
	}
	return [...seen].sort();
}

export async function captureBasis(db: CoreDb, spec: BasisSpec): Promise<Basis> {
	const rows: Basis['rows'] = {};
	if (spec.recipes) {
		const all = await withLinked(db, spec.recipes);
		for (const name of RECIPE_NAMES) {
			const t = RECIPE_TABLES[name];
			rows[name] = await db
				.select()
				.from(t as typeof recipeLines)
				.where(inArray((t as typeof recipeLines).recipeId, all))
				.orderBy((t as typeof recipeLines).id)
				.all();
		}
		rows.recipes = await db
			.select({ id: recipes.id, yieldCount: recipes.yieldCount })
			.from(recipes)
			.where(inArray(recipes.id, all))
			.orderBy(recipes.id)
			.all();
		const outputs = rows.recipe_stages.flatMap((s) => (s.outputItemId ? [s.outputItemId] : []));
		rows.items = await db
			.select({ id: items.id, basePerBatch: items.basePerBatch })
			.from(items)
			.where(inArray(items.id, outputs as string[]))
			.orderBy(items.id)
			.all();
	}
	if (spec.items)
		rows.items = await db
			.select({
				id: items.id,
				dimension: items.dimension,
				displayUnit: items.displayUnit,
				gramsPerMl: items.gramsPerMl,
				gramsPerEach: items.gramsPerEach
			})
			.from(items)
			.where(inArray(items.id, spec.items))
			.orderBy(items.id)
			.all();
	if (spec.products)
		rows.product_lines = await db
			.select()
			.from(productLines)
			.where(inArray(productLines.productId, spec.products))
			.orderBy(productLines.id)
			.all();
	if (spec.order) {
		rows.products = await db
			.select({ id: products.id, priceCents: products.priceCents, taxable: products.taxable })
			.from(products)
			.where(inArray(products.id, spec.order.productIds))
			.orderBy(products.id)
			.all();
		rows.settings = await db
			.select({ id: settings.id, taxMode: settings.taxMode, taxRateBps: settings.taxRateBps })
			.from(settings)
			.all();
	}
	return { spec, rows };
}

/** Columns put in and put back, by table, when carried: nothing the action itself writes. */
const COLUMNS = {
	recipes: { table: recipes, names: ['yieldCount'] },
	items: {
		table: items,
		names: ['basePerBatch', 'dimension', 'displayUnit', 'gramsPerMl', 'gramsPerEach']
	},
	products: { table: products, names: ['priceCents', 'taxable'] },
	settings: { table: settings, names: ['taxMode', 'taxRateBps'] }
} as const;

async function setColumns(t: CoreDb, rows: Basis['rows']) {
	for (const [name, { table, names }] of Object.entries(COLUMNS))
		for (const row of rows[name] ?? [])
			await t
				.update(table as SQLiteTable)
				.set(Object.fromEntries(names.filter((n) => n in row).map((n) => [n, row[n]])))
				.where(eq((table as typeof items).id, row.id as string))
				.run();
}

async function columnsNow(t: CoreDb, rows: Basis['rows']): Promise<Basis['rows']> {
	const out: Basis['rows'] = {};
	for (const [name, { table, names }] of Object.entries(COLUMNS)) {
		if (!rows[name]?.length) continue;
		const now: Row[] = await t
			.select()
			.from(table as typeof items)
			.where(inArray((table as typeof items).id, rows[name].map((r) => r.id) as string[]))
			.all();
		const carried = names.filter((n) => n in rows[name][0]);
		out[name] = now.map((r) => ({
			id: r.id,
			...Object.fromEntries(carried.map((n) => [n, r[n]]))
		}));
	}
	return out;
}

/** The whole rows the carried ones take the place of. */
async function rowsNow(t: CoreDb, rows: Basis['rows'], spec: BasisSpec): Promise<Basis['rows']> {
	const out: Basis['rows'] = {};
	if (spec.recipes) {
		// A stage that stores one of these items now counts too: an item has one stage at a time.
		const outputs = ids(rows.items);
		const also = await t
			.select({ id: recipeStages.recipeId })
			.from(recipeStages)
			.where(inArray(recipeStages.outputItemId, outputs))
			.all();
		const all = [...new Set([...ids(rows.recipes), ...ids(also)])];
		for (const name of RECIPE_NAMES) {
			const table = RECIPE_TABLES[name] as typeof recipeLines;
			out[name] = await t
				.select()
				.from(table)
				.where(or(inArray(table.recipeId, all), inArray(table.id, ids(rows[name]))))
				.all();
		}
	}
	if (spec.products)
		out.product_lines = await t
			.select()
			.from(productLines)
			.where(
				or(
					inArray(productLines.productId, spec.products),
					inArray(productLines.id, ids(rows.product_lines))
				)
			)
			.all();
	return out;
}

const WHOLE = { ...RECIPE_TABLES, product_lines: productLines } as Record<string, SQLiteTable>;

async function swap(t: CoreDb, out: Basis['rows'], into: Basis['rows']) {
	for (const [name, table] of Object.entries(WHOLE))
		if (out[name]?.length)
			await t
				.delete(table)
				.where(inArray((table as typeof recipeLines).id, ids(out[name])))
				.run();
	for (const [name, table] of Object.entries(WHOLE))
		for (const row of into[name] ?? [])
			await t
				.insert(table)
				.values(row as never)
				.run();
}

const sameRows = (a: Basis['rows'], b: Basis['rows']) => {
	const key = (rows: Basis['rows']) =>
		JSON.stringify(
			Object.keys(rows)
				.filter((n) => rows[n].length)
				.sort()
				.map((n) => [
					n,
					rows[n]
						.map((r) => JSON.stringify(Object.entries(r).sort(([x], [y]) => (x < y ? -1 : 1))))
						.sort()
				])
		);
	return key(a) === key(b);
};

/**
 * Runs `fn` with the basis in place of the current rows, then puts the current rows back. Inside a
 * transaction: if anything fails, the rollback puts them back.
 */
export async function withBasis<T>(t: CoreDb, basis: Basis, fn: () => Promise<T>): Promise<T> {
	const rows = await rowsNow(t, basis.rows, basis.spec);
	const columns = await columnsNow(t, basis.rows);
	if (sameRows({ ...rows, ...columns }, basis.rows)) return await fn();
	for (const now of basis.spec.items ? (columns.items ?? []) : [])
		if (basis.rows.items.some((r) => r.id === now.id && r.dimension !== now.dimension))
			throw new ValidationError({
				item: 'How this item is measured was changed in the meantime. Enter the amount again'
			});
	// Rows elsewhere name these; they're checked when the transaction ends, with all of them back.
	await t.run(sql.raw('PRAGMA defer_foreign_keys = ON'));
	await unrecorded(t, async () => {
		await swap(t, rows, basis.rows);
		await setColumns(t, basis.rows);
	});
	const result = await fn();
	await unrecorded(t, async () => {
		await setColumns(t, columns);
		await swap(t, basis.rows, rows);
	});
	return result;
}
