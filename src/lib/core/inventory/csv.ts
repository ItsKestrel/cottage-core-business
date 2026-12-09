import type { CoreDb } from '../db/types';
import { withTransaction } from '../db/transaction';
import {
	addPackage,
	createItem,
	getItem,
	listItems,
	listPackages,
	nameKey,
	updateItem,
	type Item,
	type ItemKind
} from './items';
import { overrideAverageCost, recordCount, recordOpening } from './ledger';
import { UNITS, fromBase, parseUnit, toBase, type Dimension, type UnitId } from '../../units';

export type ImportLine = {
	/** 1-based line number in the file, counting the header as row 1. */
	row: number;
	name: string;
	kind: ItemKind;
	category: string | null;
	/** Unparsed cells are null (error rows). */
	packageSize: number | null;
	unit: UnitId | null;
	costCents: number | null;
	onHand: number | null;
	minimum: number | null;
	status: 'new' | 'update' | 'error';
	existingItemId: string | null;
	/** Set when the name belongs to an archived item, so the preview can link to it. */
	archivedItemId: string | null;
	errors: string[];
};

export const MAX_CSV_BYTES = 256 * 1024;

/** RFC 4180 parser returning each record with the line it starts on. */
type RawRecord = { fields: string[]; line: number; unclosedQuoteLine?: number };

function parseRecords(text: string): RawRecord[] {
	if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
	const out: RawRecord[] = [];
	let fields: string[] = [];
	let field = '';
	let quoted = false;
	let line = 1;
	let startLine = 1;
	let quoteLine = 1;
	let pending = false; // anything seen since the last record break

	const endField = () => {
		fields.push(field);
		field = '';
	};
	const endRecord = (unclosed = false) => {
		endField();
		if (unclosed || fields.some((f) => f.trim() !== ''))
			out.push({ fields, line: startLine, unclosedQuoteLine: unclosed ? quoteLine : undefined });
		fields = [];
		pending = false;
	};

	for (let i = 0; i < text.length; i++) {
		const c = text[i];
		if (quoted) {
			if (c === '"') {
				if (text[i + 1] === '"') {
					field += '"';
					i++;
				} else quoted = false;
			} else {
				if (c === '\n') line++;
				else if (c === '\r' && text[i + 1] !== '\n') line++;
				field += c;
			}
			continue;
		}
		if (!pending) {
			startLine = line;
			pending = true;
		}
		if (c === '"' && field === '') {
			quoted = true;
			quoteLine = line;
		} else if (c === ',') endField();
		else if (c === '\r' || c === '\n') {
			if (c === '\r' && text[i + 1] === '\n') i++;
			endRecord();
			line++;
		} else field += c;
	}
	if (pending || field !== '' || fields.length) endRecord(quoted);
	return out;
}

export function parseCsv(text: string): string[][] {
	return parseRecords(text).map((r) => r.fields);
}

const COMMA_HINT = 'Use a dot for decimals, e.g. 4.99';

/**
 * Parses "$1,299.00" style text. Commas are only accepted as thousands groups.
 * Returns a number (possibly negative), null when not a finite number, or 'comma'.
 */
function parseAmount(s: string): number | null | 'comma' {
	let t = s.replace(/[$\s]/g, '');
	if (t.includes(',')) {
		if (!/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(t)) return 'comma';
		t = t.replace(/,/g, '');
	}
	if (!/^-?(\d+\.?\d*|\.\d+)$/.test(t)) return null;
	const n = Number(t);
	return Number.isFinite(n) ? n : null;
}

const HEADER_ALIASES: Record<string, string> = {
	name: 'name',
	'package size': 'size',
	size: 'size',
	unit: 'unit',
	cost: 'cost',
	price: 'cost',
	category: 'category',
	kind: 'kind',
	type: 'kind',
	'on hand': 'onHand',
	minimum: 'minimum'
};
const REQUIRED: [string, string][] = [
	['name', 'name'],
	['size', 'package size'],
	['unit', 'unit'],
	['cost', 'cost']
];
const KINDS: ItemKind[] = ['ingredient', 'packaging', 'supply'];
const DIMENSION_WORD: Record<Dimension, string> = {
	mass: 'weight',
	volume: 'volume',
	count: 'count',
	batch: 'batch'
};

export async function previewImport(
	db: CoreDb,
	text: string
): Promise<{ lines: ImportLine[]; headerError: string | null }> {
	const records = parseRecords(text);
	if (records.length === 0) return { lines: [], headerError: 'The file is empty' };
	if (records[0].unclosedQuoteLine)
		return { lines: [], headerError: 'Unclosed quote in the header row' };
	const col: Record<string, number> = {};
	records[0].fields.forEach((h, i) => {
		const key = HEADER_ALIASES[h.trim().toLowerCase().replace(/\s+/g, ' ')];
		if (key && !(key in col)) col[key] = i;
	});
	const missing = REQUIRED.filter(([key]) => !(key in col)).map(([, label]) => label);
	if (missing.length) return { lines: [], headerError: `Missing column(s): ${missing.join(', ')}` };

	const cell = (f: string[], key: string) => (key in col ? (f[col[key]] ?? '').trim() : '');
	const existing = new Map<string, Item>();
	for (const it of await listItems(db)) existing.set(nameKey(it.name), it);
	const archived = new Map(
		(await listItems(db, { archivedOnly: true })).map((i) => [nameKey(i.name), i.id] as const)
	);

	const lines: ImportLine[] = records.slice(1).map(({ fields, line, unclosedQuoteLine }) => {
		if (unclosedQuoteLine !== undefined)
			return {
				row: line,
				name: '',
				kind: 'ingredient',
				category: null,
				packageSize: null,
				unit: null,
				costCents: null,
				onHand: null,
				minimum: null,
				status: 'error',
				existingItemId: null,
				archivedItemId: null,
				errors: [`Unclosed quote starting on row ${unclosedQuoteLine}`]
			} satisfies ImportLine;
		const errors: string[] = [];
		const name = cell(fields, 'name').replace(/\s+/g, ' ');
		if (!name) errors.push('Name is empty');
		else if (name.length > 80) errors.push('Name is longer than 80 characters');

		const rawSize = parseAmount(cell(fields, 'size'));
		const size = typeof rawSize === 'number' && rawSize > 0 ? rawSize : null;
		if (rawSize === 'comma') errors.push(`Package size: ${COMMA_HINT}`);
		else if (size === null) errors.push('Package size must be a number greater than 0');

		const unitText = cell(fields, 'unit');
		const unit = parseUnit(unitText);
		if (!unit) errors.push(unitText ? `Unknown unit "${unitText}"` : 'Unit is empty');

		const rawCost = parseAmount(cell(fields, 'cost'));
		const cost = typeof rawCost === 'number' && rawCost >= 0 ? rawCost : null;
		if (rawCost === 'comma') errors.push(`Cost: ${COMMA_HINT}`);
		else if (cost === null) errors.push('Cost must be a number of 0 or more');

		const kindText = cell(fields, 'kind').toLowerCase();
		const kind = (kindText === '' ? 'ingredient' : kindText) as ItemKind;
		if (!KINDS.includes(kind)) errors.push('Kind must be ingredient, packaging or supply');

		const optional = (key: string, label: string) => {
			const t = cell(fields, key);
			if (t === '') return null;
			const n = parseAmount(t);
			if (n === 'comma') errors.push(`${label}: ${COMMA_HINT}`);
			else if (n === null) errors.push(`${label} must be a number`);
			else if (n < 0) errors.push(`${label} must be 0 or more`);
			else return n;
			return null;
		};
		const onHand = optional('onHand', 'On hand');
		const minimum = optional('minimum', 'Minimum');

		const found = name ? existing.get(nameKey(name)) : undefined;
		const archivedItemId = name && !found ? (archived.get(nameKey(name)) ?? null) : null;
		if (archivedItemId)
			errors.push('An archived item has this name - restore it from Inventory > Archived');
		if (found?.kind === 'made') errors.push('Kind must be ingredient, packaging or supply');
		if (found && unit && UNITS[unit].dimension !== found.dimension)
			errors.push(`Existing item is measured by ${DIMENSION_WORD[found.dimension]}`);

		const costCents = cost === null ? null : Number((cost * 100).toPrecision(12));
		if (!errors.length && size !== null && unit && costCents !== null) {
			const units = {
				dimension: found?.dimension ?? UNITS[unit].dimension,
				gramsPerMl: found?.gramsPerMl ?? null,
				gramsPerEach: found?.gramsPerEach ?? null,
				basePerBatch: found?.basePerBatch ?? null
			};
			const sizeBase = toBase(size, unit, units);
			const finite = (n: number | null) => n === null || Number.isFinite(toBase(n, unit, units));
			if (!(sizeBase > 0) || !Number.isFinite(costCents / sizeBase))
				errors.push('Package size or cost is out of range');
			if (!finite(onHand) || !finite(minimum)) errors.push('On hand or minimum is out of range');
		}

		return {
			row: line,
			name,
			kind: KINDS.includes(kind) ? kind : 'ingredient',
			category: cell(fields, 'category') || null,
			packageSize: size,
			unit,
			costCents,
			onHand,
			minimum,
			status: errors.length ? 'error' : found ? 'update' : 'new',
			existingItemId: found?.id ?? null,
			archivedItemId,
			errors
		} satisfies ImportLine;
	});

	const seen = new Map<string, ImportLine[]>();
	for (const l of lines) {
		if (!l.name) continue;
		const k = nameKey(l.name);
		const g = seen.get(k);
		if (g) g.push(l);
		else seen.set(k, [l]);
	}
	for (const group of seen.values()) {
		if (group.length < 2) continue;
		for (const l of group) {
			l.errors.push('Listed twice in this file');
			l.status = 'error';
		}
	}
	return { lines, headerError: null };
}

export async function applyImport(
	db: CoreDb,
	text: string,
	userId: string | null,
	now: number
): Promise<{ created: number; updated: number; skipped: number }> {
	return await withTransaction(db, async (t) => {
		const { lines, headerError } = await previewImport(t, text);
		let created = 0;
		let updated = 0;
		let skipped = 0;
		if (headerError) return { created, updated, skipped };
		for (const line of lines) {
			if (line.status === 'error') {
				skipped++;
				continue;
			}
			const l = line as ImportLine & { packageSize: number; unit: UnitId; costCents: number };
			let item: Item;
			if (l.status === 'new') {
				item = await createItem(t, {
					name: l.name,
					kind: l.kind,
					category: l.category,
					dimension: UNITS[l.unit].dimension,
					displayUnit: l.unit,
					minimum: l.minimum
				});
				created++;
			} else {
				item = (await getItem(t, l.existingItemId!))!;
				if (l.minimum !== null || l.category !== null) {
					await updateItem(t, item.id, {
						name: item.name,
						kind: item.kind,
						dimension: item.dimension,
						displayUnit: item.displayUnit,
						gramsPerMl: item.gramsPerMl,
						gramsPerEach: item.gramsPerEach,
						basePerBatch: item.basePerBatch,
						countLabel: item.countLabel,
						costWindow: item.costWindow,
						category: l.category ?? item.category,
						minimum:
							l.minimum !== null
								? fromBase(toBase(l.minimum, l.unit, item), item.displayUnit, item)
								: item.minimumBase === null
									? null
									: fromBase(item.minimumBase, item.displayUnit, item)
					});
				}
				updated++;
			}
			const sizeBase = toBase(l.packageSize, l.unit, item);
			if (
				!(await listPackages(t, item.id)).some(
					(p) => !p.needsSize && Math.abs(p.sizeBase - sizeBase) < 1e-6
				)
			)
				await addPackage(t, item.id, { size: l.packageSize, unit: l.unit });
			const unitCostCents = l.costCents / sizeBase;
			const note = 'CSV import';
			if (l.status === 'new' && l.onHand !== null && l.onHand > 0)
				await recordOpening(t, {
					itemId: item.id,
					qtyBase: toBase(l.onHand, l.unit, item),
					unitCostCents,
					occurredAt: now,
					userId,
					note
				});
			else {
				await overrideAverageCost(t, {
					itemId: item.id,
					unitCostCents,
					occurredAt: now,
					userId,
					note
				});
				// An existing item's on hand is set to the given value, not added to.
				if (l.status === 'update' && l.onHand !== null)
					await recordCount(t, {
						occurredAt: now,
						userId,
						counts: [{ itemId: item.id, actualBase: toBase(l.onHand, l.unit, item), reason: note }]
					});
			}
		}
		return { created, updated, skipped };
	});
}
