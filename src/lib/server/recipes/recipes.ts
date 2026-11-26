import { asc, eq, isNull } from 'drizzle-orm';
import type { AppDb } from '../db';
import { items, products, recipeContainers, recipeLines, recipes } from '../db/schema';
import { ValidationError } from '../errors';
import { ARCHIVED_NAME, createItem, getItem, nameKey, type Item } from '../inventory/items';
import { ARCHIVED_PRODUCT_NAME, createProduct } from '../products/products';
import { parseAmount } from '../../amount';
import { parseMoney } from '../../money';
import type { RecipeDraft, RecipeLineDraft } from '../../recipe-draft';
import {
	costRecipe,
	qtyBaseOf,
	recipeWarnings,
	type CostLine,
	type RecipeCost,
	type RecipeWarning,
	type WarningLine
} from '../../recipe-cost';
import {
	UNITS,
	UnitConversionError,
	formatQty,
	toBase,
	type ItemUnits,
	type UnitId
} from '../../units';

export type RecipeDetailLine =
	| {
			kind: 'ingredient' | 'packaging';
			itemId: string;
			itemName: string;
			itemArchived: boolean;
			qty: number;
			qtyBase: number | null;
			unit: UnitId;
			onHandBase: number;
			warning: string | null;
			amountText: string;
			containerId: string | null;
			per: 'batch' | 'item';
			centsPerBase: number;
			hasCost: boolean;
			units: ItemUnits;
	  }
	| { kind: 'extra'; description: string; costCents: number; per: 'batch' | 'item' };

export type RecipeDetail = {
	id: string;
	name: string;
	yieldCount: number;
	method: string;
	notes: string;
	photo: string | null;
	archived: boolean;
	product: { id: string; name: string; priceCents: number; archived: boolean } | null;
	containers: { id: string; number: number; name: string }[];
	lines: RecipeDetailLine[];
	steps: string[];
	cost: RecipeCost;
	warnings: RecipeWarning[];
};

const clean = (s: unknown) => (typeof s === 'string' ? s.trim().replace(/\s+/g, ' ') : '');

/** Re-keys a service's field errors onto one form field, keeping the message. */
function rekey<T>(field: string, fn: () => T): T {
	try {
		return fn();
	} catch (e) {
		if (!(e instanceof ValidationError)) throw e;
		throw new ValidationError({ [field]: Object.values(e.fields)[0] ?? e.message });
	}
}

type PlannedLine =
	| {
			kind: 'ingredient' | 'packaging';
			itemId: string | null;
			newItem: { name: string; unit: UnitId; kind: 'ingredient' | 'packaging' } | null;
			qty: number;
			unit: UnitId;
			containerKey: string | null;
			per: 'batch' | 'item' | null;
			at: number;
	  }
	| { kind: 'extra'; description: string; costCents: number; per: 'batch' | 'item' };

function lineIsEmpty(line: RecipeLineDraft): boolean {
	if (line.kind === 'extra') return !clean(line.description) && !clean(line.cost);
	const hasItem = line.newItem ? !!clean(line.newItem.name) : !!line.itemId;
	return !hasItem && !clean(line.amount);
}

export function saveRecipe(db: AppDb, draft: RecipeDraft, id?: string): string {
	const errors: Record<string, string> = {};

	if (id && !db.select({ id: recipes.id }).from(recipes).where(eq(recipes.id, id)).get())
		throw new ValidationError({ name: 'Recipe not found' });

	const name = clean(draft.name);
	if (name.length < 1 || name.length > 80) errors.name = 'Enter a name';
	else {
		const dupe = db
			.select({ id: recipes.id, archivedAt: recipes.archivedAt })
			.from(recipes)
			.where(eq(recipes.nameKey, nameKey(name)))
			.get();
		if (dupe && dupe.id !== id)
			errors.name =
				dupe.archivedAt !== null
					? 'An archived recipe has this name - restore it from Archived'
					: 'A recipe already has this name';
	}

	const yieldText = clean(draft.yieldCount);
	const yieldCount = /^\d+$/.test(yieldText) ? Number(yieldText) : NaN;
	if (!(yieldCount >= 1 && yieldCount <= 10000))
		errors.yieldCount = 'Yield must be a whole number from 1 to 10000';

	// Product: an existing one (made by no other recipe) or a new one made with the recipe.
	let productId: string | null = null;
	let newProduct: { name: string; priceCents: number } | null = null;
	const np = draft.newProduct;
	if (np && (clean(np.name) || clean(np.price))) {
		let priceCents = 0;
		try {
			priceCents = parseMoney(np.price ?? '') ?? 0;
		} catch (e) {
			if (!(e instanceof RangeError)) throw e;
			errors.product = 'Price must be 0 or more';
		}
		const pName = clean(np.name);
		if (!pName || pName.length > 80) errors.product = 'Enter a name';
		else {
			const dupe = db
				.select({ archivedAt: products.archivedAt })
				.from(products)
				.where(eq(products.nameKey, nameKey(pName)))
				.get();
			if (dupe)
				errors.product =
					dupe.archivedAt !== null ? ARCHIVED_PRODUCT_NAME : 'A product already has this name';
		}
		newProduct = { name: np.name ?? '', priceCents };
	} else if (draft.productId) {
		const p = db.select().from(products).where(eq(products.id, draft.productId)).get();
		if (!p) errors.product = 'Choose a product';
		else {
			const owner = db.select().from(recipes).where(eq(recipes.productId, p.id)).get();
			if (owner && owner.id !== id)
				errors.product = `This product is already made by ${owner.name}`;
			else productId = p.id;
		}
	}

	const containerKeys = new Set<string>();
	const containerNames: string[] = [];
	draft.containers.forEach((c, i) => {
		const n = clean(c.name);
		if (!n) errors[`containers.${i}.name`] = 'Name each container';
		containerNames.push(n);
		containerKeys.add(c.key);
	});

	const planned: PlannedLine[] = [];
	const newNames = new Map<string, 'ingredient' | 'packaging'>();
	draft.lines.forEach((line, i) => {
		if (lineIsEmpty(line)) return;
		const key = (field: string) => `lines.${i}.${field}`;
		if (line.kind === 'extra') {
			const description = clean(line.description);
			if (!description) errors[key('description')] = 'Enter a description';
			let costCents = 0;
			try {
				const parsed = parseMoney(line.cost ?? '');
				if (parsed === null) errors[key('cost')] = 'Cost must be 0 or more';
				else costCents = parsed;
			} catch (e) {
				if (!(e instanceof RangeError)) throw e;
				errors[key('cost')] = 'Cost must be 0 or more';
			}
			if (description && !errors[key('cost')])
				planned.push({
					kind: 'extra',
					description,
					costCents,
					per: line.per === 'item' ? 'item' : 'batch'
				});
			return;
		}

		const unitOk = Object.hasOwn(UNITS, line.unit);
		if (!unitOk) errors[key('unit')] = 'Choose a unit';
		const amountText = clean(line.amount);
		const parsedQty = parseAmount(amountText);
		const qty = parsedQty ?? NaN;
		if (parsedQty === null) errors[key('amount')] = 'Enter an amount like 2, 1.5 or 1 1/2';
		else if (!(qty > 0)) errors[key('amount')] = 'Amount must be greater than 0';

		const allowed = line.kind === 'ingredient' ? ['ingredient'] : ['packaging', 'supply'];
		let itemId: string | null = null;
		let newItem: { name: string; unit: UnitId; kind: 'ingredient' | 'packaging' } | null = null;
		if (line.newItem) {
			const n = clean(line.newItem.name);
			const k = nameKey(n);
			if (!n) errors[key('item')] = 'Enter a name for the new item';
			else if (n.length > 80) errors[key('item')] = 'Name must be 1 to 80 characters';
			else {
				const existing = db.select().from(items).where(eq(items.nameKey, k)).get();
				if (existing) {
					if (existing.archivedAt !== null) errors[key('item')] = ARCHIVED_NAME;
					else if (!allowed.includes(existing.kind)) errors[key('item')] = 'Choose an item';
					else itemId = existing.id;
				} else if (newNames.has(k)) {
					if (newNames.get(k) !== line.kind) errors[key('item')] = 'Choose an item';
					else newItem = { name: n, unit: line.unit as UnitId, kind: line.kind };
				} else {
					newNames.set(k, line.kind);
					newItem = { name: n, unit: line.unit as UnitId, kind: line.kind };
				}
			}
		} else {
			const item = line.itemId ? getItem(db, line.itemId) : null;
			if (!item || !allowed.includes(item.kind)) errors[key('item')] = 'Choose an item';
			else itemId = item.id;
		}

		let containerKey: string | null = null;
		if (line.kind === 'ingredient' && line.container !== null && line.container !== undefined) {
			if (!containerKeys.has(line.container)) errors[key('container')] = 'Choose a container';
			else containerKey = line.container;
		}

		if (!unitOk || !(qty > 0) || errors[key('item')] || errors[key('container')]) return;
		planned.push({
			kind: line.kind,
			itemId,
			newItem,
			qty,
			unit: line.unit as UnitId,
			containerKey,
			per: line.kind === 'packaging' ? (line.per === 'item' ? 'item' : 'batch') : null,
			at: i
		});
	});

	if (Object.keys(errors).length) throw new ValidationError(errors);

	const now = Date.now();

	return db.transaction((tx) => {
		const t = tx as unknown as AppDb;
		if (newProduct) {
			productId = rekey('product', () =>
				createProduct(t, {
					name: newProduct.name,
					priceCents: newProduct.priceCents,
					taxable: true,
					forSale: true
				})
			).id;
		}

		// A repeated new name is created once, by the first line that uses it.
		const created = new Map<string, string>();
		const resolved = planned.map((p) => {
			if (p.kind === 'extra' || !p.newItem) return p;
			const k = nameKey(p.newItem.name);
			let itemId = created.get(k);
			if (!itemId) {
				const { name: itemName, unit, kind } = p.newItem;
				const dimension = UNITS[unit].dimension;
				itemId = rekey(`lines.${p.at}.item`, () =>
					createItem(t, {
						name: itemName,
						kind,
						dimension,
						displayUnit: dimension === 'count' ? 'each' : unit,
						category: null
					})
				).id;
				created.set(k, itemId);
			}
			return { ...p, itemId };
		});

		const recipeId = id ?? crypto.randomUUID();
		const values = {
			name,
			nameKey: nameKey(name),
			yieldCount,
			productId,
			method: draft.method ?? '',
			notes: draft.notes ?? '',
			updatedAt: now
		};
		if (id) {
			t.update(recipes).set(values).where(eq(recipes.id, id)).run();
			t.delete(recipeLines).where(eq(recipeLines.recipeId, id)).run();
			t.delete(recipeContainers).where(eq(recipeContainers.recipeId, id)).run();
		} else {
			t.insert(recipes)
				.values({ id: recipeId, ...values, createdAt: now })
				.run();
		}

		const containerIds = new Map<string, string>();
		draft.containers.forEach((c, i) => {
			const cid = crypto.randomUUID();
			containerIds.set(c.key, cid);
			t.insert(recipeContainers)
				.values({ id: cid, recipeId, number: i + 1, name: containerNames[i] })
				.run();
		});
		resolved.forEach((p, position) => {
			const base = { id: crypto.randomUUID(), recipeId, position, kind: p.kind };
			if (p.kind === 'extra')
				t.insert(recipeLines)
					.values({ ...base, description: p.description, costCents: p.costCents, per: p.per })
					.run();
			else
				t.insert(recipeLines)
					.values({
						...base,
						itemId: p.itemId,
						qty: p.qty,
						unit: p.unit,
						containerId: p.containerKey ? (containerIds.get(p.containerKey) ?? null) : null,
						per: p.per
					})
					.run();
		});
		return recipeId;
	});
}

function conversionMessage(name: string, qty: number, unit: UnitId, units: ItemUnits) {
	try {
		toBase(qty, unit, units);
	} catch (e) {
		if (e instanceof UnitConversionError) return `${name}: ${e.message}`;
		throw e;
	}
	return null;
}

function detailOf(db: AppDb, r: typeof recipes.$inferSelect): RecipeDetail {
	const product = r.productId
		? db.select().from(products).where(eq(products.id, r.productId)).get()
		: undefined;
	const containers = db
		.select()
		.from(recipeContainers)
		.where(eq(recipeContainers.recipeId, r.id))
		.orderBy(asc(recipeContainers.number))
		.all()
		.map((c) => ({ id: c.id, number: c.number, name: c.name }));
	const rows = db
		.select()
		.from(recipeLines)
		.where(eq(recipeLines.recipeId, r.id))
		.orderBy(asc(recipeLines.position))
		.all();

	const lines: RecipeDetailLine[] = [];
	const costLines: CostLine[] = [];
	const warnLines: WarningLine[] = [];
	for (const row of rows) {
		const per = row.per === 'item' ? 'item' : 'batch';
		if (row.kind === 'extra') {
			const costCents = row.costCents ?? 0;
			lines.push({ kind: 'extra', description: row.description ?? '', costCents, per });
			costLines.push({ kind: 'extra', cents: costCents, per });
			continue;
		}
		const item = getItem(db, row.itemId!) as Item;
		const qty = row.qty ?? 0;
		const unit = row.unit as UnitId;
		const units: ItemUnits = {
			dimension: item.dimension,
			gramsPerMl: item.gramsPerMl,
			gramsPerEach: item.gramsPerEach,
			basePerBatch: item.basePerBatch
		};
		const qtyBase = qtyBaseOf(qty, unit, units);
		const hasCost = item.avgCostCentsPerBase > 0;
		const kind = row.kind as 'ingredient' | 'packaging';
		lines.push({
			kind,
			itemId: item.id,
			itemName: item.name,
			itemArchived: item.archived,
			qty,
			qtyBase,
			unit,
			onHandBase: item.onHandBase,
			warning: conversionMessage(item.name, qty, unit, units),
			amountText: `${formatQty(qty)} ${UNITS[unit].label}`,
			containerId: row.containerId,
			per,
			centsPerBase: item.avgCostCentsPerBase,
			hasCost,
			units
		});
		costLines.push({ kind, qtyBase, per, centsPerBase: item.avgCostCentsPerBase, hasCost });
		warnLines.push({
			kind,
			itemId: item.id,
			itemName: item.name,
			qty,
			unit,
			per,
			units,
			onHandBase: item.onHandBase
		});
	}

	return {
		id: r.id,
		name: r.name,
		yieldCount: r.yieldCount,
		method: r.method,
		notes: r.notes,
		photo: r.photo,
		archived: r.archivedAt !== null,
		product: product
			? {
					id: product.id,
					name: product.name,
					priceCents: product.priceCents,
					archived: product.archivedAt !== null
				}
			: null,
		containers,
		lines,
		steps: r.method
			.split('\n')
			.map((s) => s.trim())
			.filter(Boolean),
		cost: costRecipe(costLines, r.yieldCount),
		warnings: recipeWarnings(warnLines, r.yieldCount, 1)
	};
}

export function getRecipe(db: AppDb, id: string): RecipeDetail | null {
	const r = db.select().from(recipes).where(eq(recipes.id, id)).get();
	return r ? detailOf(db, r) : null;
}

export function listRecipes(db: AppDb, opts: { includeArchived?: boolean } = {}): RecipeDetail[] {
	const rows = db
		.select()
		.from(recipes)
		.where(opts.includeArchived ? undefined : isNull(recipes.archivedAt))
		.all();
	return rows
		.map((r) => detailOf(db, r))
		.sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase(), 'en'));
}

export function recipeForProduct(db: AppDb, productId: string): RecipeDetail | null {
	const r = db.select().from(recipes).where(eq(recipes.productId, productId)).get();
	return r ? detailOf(db, r) : null;
}

export function setRecipePhoto(db: AppDb, id: string, photo: string | null): void {
	db.update(recipes).set({ photo }).where(eq(recipes.id, id)).run();
}

export function archiveRecipe(db: AppDb, id: string): void {
	db.update(recipes).set({ archivedAt: Date.now() }).where(eq(recipes.id, id)).run();
}

export function restoreRecipe(db: AppDb, id: string): void {
	db.update(recipes).set({ archivedAt: null }).where(eq(recipes.id, id)).run();
}

export function toDraft(detail: RecipeDetail): RecipeDraft {
	return {
		name: detail.name,
		yieldCount: String(detail.yieldCount),
		productId: detail.product?.id ?? '',
		method: detail.method,
		notes: detail.notes,
		containers: detail.containers.map((c) => ({ key: c.id, name: c.name })),
		lines: detail.lines.map((l, i): RecipeLineDraft => {
			const key = `line-${i}`;
			if (l.kind === 'extra')
				return {
					key,
					kind: 'extra',
					description: l.description,
					cost: (l.costCents / 100).toFixed(2),
					per: l.per
				};
			if (l.kind === 'packaging')
				return {
					key,
					kind: 'packaging',
					itemId: l.itemId,
					amount: String(l.qty),
					unit: l.unit,
					per: l.per
				};
			return {
				key,
				kind: 'ingredient',
				itemId: l.itemId,
				amount: String(l.qty),
				unit: l.unit,
				container: l.containerId
			};
		})
	};
}
