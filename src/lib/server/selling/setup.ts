import { asc, eq, isNull } from 'drizzle-orm';
import type { AppDb } from '../db';
import { paymentTypes, savedDiscounts } from '../db/schema';
import { ValidationError } from '../errors';

export type PaymentType = {
	id: string;
	label: string;
	position: number;
	isCash: boolean;
	archived: boolean;
};

export type SavedDiscount = {
	id: string;
	label: string;
	kind: 'percent' | 'amount';
	/** Basis points for percent, cents for amount. */
	value: number;
	position: number;
	archived: boolean;
};

function cleanLabel(raw: string): string {
	const label = (raw ?? '').trim().replace(/\s+/g, ' ');
	if (!label) throw new ValidationError({ label: 'Enter a name' });
	return label;
}

const key = (s: string) => s.toLowerCase();

/** Swaps position with the neighbouring live row in the given direction. */
function movePosition<T extends { id: string; position: number; archivedAt: number | null }>(
	rows: T[],
	id: string,
	dir: -1 | 1,
	write: (rowId: string, position: number) => void
) {
	const live = rows.filter((r) => r.archivedAt === null);
	const i = live.findIndex((r) => r.id === id);
	const j = i + dir;
	if (i < 0 || j < 0 || j >= live.length) return;
	write(live[i].id, live[j].position);
	write(live[j].id, live[i].position);
}

// ---- payment types ----

type PayRow = typeof paymentTypes.$inferSelect;
const toPay = (r: PayRow): PaymentType => ({
	id: r.id,
	label: r.label,
	position: r.position,
	isCash: r.isCash,
	archived: r.archivedAt !== null
});

function payRows(db: AppDb): PayRow[] {
	return db
		.select()
		.from(paymentTypes)
		.orderBy(asc(paymentTypes.position), asc(paymentTypes.label))
		.all();
}

function getPay(db: AppDb, id: string): PayRow {
	const row = db.select().from(paymentTypes).where(eq(paymentTypes.id, id)).get();
	if (!row) throw new ValidationError({ paymentType: 'Payment type not found' });
	return row;
}

export function listPaymentTypes(
	db: AppDb,
	opts: { includeArchived?: boolean } = {}
): PaymentType[] {
	return payRows(db)
		.filter((r) => opts.includeArchived || r.archivedAt === null)
		.map(toPay);
}

export function savePaymentType(
	db: AppDb,
	input: { id?: string; label: string; isCash: boolean }
): PaymentType {
	const label = cleanLabel(input.label);
	const rows = payRows(db);
	const clash = rows.find(
		(r) => r.archivedAt === null && r.id !== input.id && key(r.label) === key(label)
	);
	if (clash) throw new ValidationError({ label: 'A payment type already has this name' });
	if (input.id) {
		getPay(db, input.id);
		db.update(paymentTypes)
			.set({ label, isCash: !!input.isCash })
			.where(eq(paymentTypes.id, input.id))
			.run();
		return toPay(getPay(db, input.id));
	}
	const id = crypto.randomUUID();
	const position = Math.max(-1, ...rows.map((r) => r.position)) + 1;
	db.insert(paymentTypes).values({ id, label, position, isCash: !!input.isCash }).run();
	return toPay(getPay(db, id));
}

export function archivePaymentType(db: AppDb, id: string): void {
	getPay(db, id);
	db.update(paymentTypes).set({ archivedAt: Date.now() }).where(eq(paymentTypes.id, id)).run();
}

export function restorePaymentType(db: AppDb, id: string): void {
	const row = getPay(db, id);
	const clash = payRows(db).find(
		(r) => r.archivedAt === null && r.id !== id && key(r.label) === key(row.label)
	);
	if (clash) throw new ValidationError({ label: 'A payment type already has this name' });
	db.update(paymentTypes).set({ archivedAt: null }).where(eq(paymentTypes.id, id)).run();
}

export function movePaymentType(db: AppDb, id: string, dir: -1 | 1): void {
	db.transaction((tx) => {
		const t = tx as unknown as AppDb;
		movePosition(payRows(t), id, dir, (rowId, position) =>
			t.update(paymentTypes).set({ position }).where(eq(paymentTypes.id, rowId)).run()
		);
	});
}

// ---- saved discounts ----

type DiscRow = typeof savedDiscounts.$inferSelect;
const toDisc = (r: DiscRow): SavedDiscount => ({
	id: r.id,
	label: r.label,
	kind: r.kind,
	value: r.value,
	position: r.position,
	archived: r.archivedAt !== null
});

function discRows(db: AppDb): DiscRow[] {
	return db
		.select()
		.from(savedDiscounts)
		.orderBy(asc(savedDiscounts.position), asc(savedDiscounts.label))
		.all();
}

function getDisc(db: AppDb, id: string): DiscRow {
	const row = db.select().from(savedDiscounts).where(eq(savedDiscounts.id, id)).get();
	if (!row) throw new ValidationError({ discount: 'Saved discount not found' });
	return row;
}

export function listSavedDiscounts(
	db: AppDb,
	opts: { includeArchived?: boolean } = {}
): SavedDiscount[] {
	return discRows(db)
		.filter((r) => opts.includeArchived || r.archivedAt === null)
		.map(toDisc);
}

export function saveSavedDiscount(
	db: AppDb,
	input: { id?: string; label: string; kind: 'percent' | 'amount'; value: number }
): SavedDiscount {
	const label = cleanLabel(input.label);
	const { kind, value } = input;
	if (kind !== 'percent' && kind !== 'amount')
		throw new ValidationError({ kind: 'Choose percent or amount' });
	if (kind === 'percent') {
		if (!Number.isInteger(value) || value < 1 || value > 10000)
			throw new ValidationError({ value: 'Percent must be more than 0 and at most 100' });
	} else if (!Number.isInteger(value) || value < 1) {
		throw new ValidationError({ value: 'Amount must be more than 0' });
	}
	const rows = discRows(db);
	const clash = rows.find(
		(r) => r.archivedAt === null && r.id !== input.id && key(r.label) === key(label)
	);
	if (clash) throw new ValidationError({ label: 'A saved discount already has this name' });
	if (input.id) {
		getDisc(db, input.id);
		db.update(savedDiscounts)
			.set({ label, kind, value })
			.where(eq(savedDiscounts.id, input.id))
			.run();
		return toDisc(getDisc(db, input.id));
	}
	const id = crypto.randomUUID();
	const position = Math.max(-1, ...rows.map((r) => r.position)) + 1;
	db.insert(savedDiscounts).values({ id, label, kind, value, position }).run();
	return toDisc(getDisc(db, id));
}

export function archiveSavedDiscount(db: AppDb, id: string): void {
	getDisc(db, id);
	db.update(savedDiscounts).set({ archivedAt: Date.now() }).where(eq(savedDiscounts.id, id)).run();
}

export function restoreSavedDiscount(db: AppDb, id: string): void {
	const row = getDisc(db, id);
	const clash = discRows(db).find(
		(r) => r.archivedAt === null && r.id !== id && key(r.label) === key(row.label)
	);
	if (clash) throw new ValidationError({ label: 'A saved discount already has this name' });
	db.update(savedDiscounts).set({ archivedAt: null }).where(eq(savedDiscounts.id, id)).run();
}

export function moveSavedDiscount(db: AppDb, id: string, dir: -1 | 1): void {
	db.transaction((tx) => {
		const t = tx as unknown as AppDb;
		movePosition(discRows(t), id, dir, (rowId, position) =>
			t.update(savedDiscounts).set({ position }).where(eq(savedDiscounts.id, rowId)).run()
		);
	});
}
