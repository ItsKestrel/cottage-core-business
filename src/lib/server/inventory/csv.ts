import type { AppDb } from '../db';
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
import { overrideAverageCost, recordOpening } from './ledger';
import { UNITS, fromBase, parseUnit, toBase, type Dimension, type UnitId } from '../../units';

export type ImportLine = {
	/** 1-based line number in the file, counting the header as row 1. */
	row: number;
	name: string;
	kind: ItemKind;
	category: string | null;
	packageSize: number;
	unit: UnitId;
	costCents: number;
	onHand: number | null;
	minimum: number | null;
	status: 'new' | 'update' | 'error';
	existingItemId: string | null;
	errors: string[];
};

export const MAX_CSV_BYTES = 1024 * 1024;

/** RFC 4180 parser returning each record with the line it starts on. */
function parseRecords(text: string): { fields: string[]; line: number }[] {
	if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
	const out: { fields: string[]; line: number }[] = [];
	let fields: string[] = [];
	let field = '';
	let quoted = false;
	let line = 1;
	let startLine = 1;
	let pending = false; // anything seen since the last record break

	const endField = () => {
		fields.push(field);
		field = '';
	};
	const endRecord = () => {
		endField();
		if (fields.some((f) => f.trim() !== '')) out.push({ fields, line: startLine });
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
		if (c === '"' && field === '') quoted = true;
		else if (c === ',') endField();
		else if (c === '\r' || c === '\n') {
			if (c === '\r' && text[i + 1] === '\n') i++;
			endRecord();
			line++;
		} else field += c;
	}
	if (pending || field !== '' || fields.length) endRecord();
	return out;
}

export function parseCsv(text: string): string[][] {
	return parseRecords(text).map((r) => r.fields);
}

/** Parses "$1,299.00" style text; null when it is not a plain non-negative number. */
function parseAmount(s: string): number | null {
	const t = s.replace(/[$\s,]/g, '');
	if (!/^(\d+\.?\d*|\.\d+)$/.test(t)) return null;
	return Number(t);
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
	count: 'count'
};

export function previewImport(
	db: AppDb,
	text: string
): { lines: ImportLine[]; headerError: string | null } {
	const records = parseRecords(text);
	if (records.length === 0) return { lines: [], headerError: 'The file is empty' };
	const col: Record<string, number> = {};
	records[0].fields.forEach((h, i) => {
		const key = HEADER_ALIASES[h.trim().toLowerCase().replace(/\s+/g, ' ')];
		if (key && !(key in col)) col[key] = i;
	});
	const missing = REQUIRED.filter(([key]) => !(key in col)).map(([, label]) => label);
	if (missing.length) return { lines: [], headerError: `Missing column(s): ${missing.join(', ')}` };

	const cell = (f: string[], key: string) => (key in col ? (f[col[key]] ?? '').trim() : '');
	const existing = new Map<string, Item>();
	for (const it of listItems(db)) existing.set(nameKey(it.name), it);
	const archived = new Set(
		listItems(db, { includeArchived: true })
			.filter((i) => i.archived)
			.map((i) => nameKey(i.name))
	);

	const lines: ImportLine[] = records.slice(1).map(({ fields, line }) => {
		const errors: string[] = [];
		const name = cell(fields, 'name').replace(/\s+/g, ' ');
		if (!name) errors.push('Name is empty');
		else if (name.length > 80) errors.push('Name is longer than 80 characters');

		const size = parseAmount(cell(fields, 'size'));
		if (size === null || !(size > 0)) errors.push('Package size must be a number greater than 0');

		const unitText = cell(fields, 'unit');
		const unit = parseUnit(unitText);
		if (!unit) errors.push(unitText ? `Unknown unit "${unitText}"` : 'Unit is empty');

		const cost = parseAmount(cell(fields, 'cost'));
		if (cost === null) errors.push('Cost must be a number of 0 or more');

		const kindText = cell(fields, 'kind').toLowerCase();
		const kind = (kindText === '' ? 'ingredient' : kindText) as ItemKind;
		if (!KINDS.includes(kind)) errors.push('Kind must be ingredient, packaging or supply');

		const optional = (key: string, label: string) => {
			const t = cell(fields, key);
			if (t === '') return null;
			const n = parseAmount(t);
			if (n === null) errors.push(`${label} must be a number`);
			return n;
		};
		const onHand = optional('onHand', 'On hand');
		const minimum = optional('minimum', 'Minimum');

		const found = name ? existing.get(nameKey(name)) : undefined;
		if (name && !found && archived.has(nameKey(name)))
			errors.push('An archived item has this name - restore it first');
		if (found && unit && UNITS[unit].dimension !== found.dimension)
			errors.push(`Existing item is measured by ${DIMENSION_WORD[found.dimension]}`);

		return {
			row: line,
			name,
			kind: KINDS.includes(kind) ? kind : 'ingredient',
			category: cell(fields, 'category') || null,
			packageSize: size ?? 0,
			unit: unit ?? 'each',
			costCents: cost === null ? 0 : Number((cost * 100).toPrecision(12)),
			onHand,
			minimum,
			status: errors.length ? 'error' : found ? 'update' : 'new',
			existingItemId: found?.id ?? null,
			errors
		} satisfies ImportLine;
	});

	const seen = new Map<string, ImportLine[]>();
	for (const l of lines) {
		if (!l.name) continue;
		const k = nameKey(l.name);
		seen.set(k, [...(seen.get(k) ?? []), l]);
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

export function applyImport(
	db: AppDb,
	text: string,
	userId: string | null,
	now: number
): { created: number; updated: number; skipped: number } {
	return db.transaction((tx) => {
		const t = tx as unknown as AppDb;
		const { lines, headerError } = previewImport(t, text);
		let created = 0;
		let updated = 0;
		let skipped = 0;
		if (headerError) return { created, updated, skipped };
		for (const l of lines) {
			if (l.status === 'error') {
				skipped++;
				continue;
			}
			let item: Item;
			if (l.status === 'new') {
				item = createItem(t, {
					name: l.name,
					kind: l.kind,
					category: l.category,
					dimension: UNITS[l.unit].dimension,
					displayUnit: l.unit,
					minimum: l.minimum
				});
				created++;
			} else {
				item = getItem(t, l.existingItemId!)!;
				if (l.minimum !== null || l.category !== null) {
					updateItem(t, item.id, {
						name: item.name,
						kind: item.kind,
						dimension: item.dimension,
						displayUnit: item.displayUnit,
						gramsPerMl: item.gramsPerMl,
						gramsPerEach: item.gramsPerEach,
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
			if (!listPackages(t, item.id).some((p) => Math.abs(p.sizeBase - sizeBase) < 1e-6))
				addPackage(t, item.id, { size: l.packageSize, unit: l.unit });
			const unitCostCents = l.costCents / sizeBase;
			const note = 'CSV import';
			if (l.onHand !== null && l.onHand > 0)
				recordOpening(t, {
					itemId: item.id,
					qtyBase: toBase(l.onHand, l.unit, item),
					unitCostCents,
					occurredAt: now,
					userId,
					note
				});
			else
				overrideAverageCost(t, { itemId: item.id, unitCostCents, occurredAt: now, userId, note });
		}
		return { created, updated, skipped };
	});
}
