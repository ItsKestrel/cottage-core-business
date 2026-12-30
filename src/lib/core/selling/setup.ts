import { asc, eq, isNull } from 'drizzle-orm';
import type { CoreDb } from '../db/types';
import { withTransaction } from '../db/transaction';
import { paymentTypes, savedDiscounts } from '../db/schema';
import { ValidationError } from '../errors';
import { movePosition } from '../move-position';
import { clock, newId } from '../action-scope';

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

// ---- payment types ----

type PayRow = typeof paymentTypes.$inferSelect;
const toPay = (r: PayRow): PaymentType => ({
	id: r.id,
	label: r.label,
	position: r.position,
	isCash: r.isCash,
	archived: r.archivedAt !== null
});

async function payRows(db: CoreDb): Promise<PayRow[]> {
	return await db
		.select()
		.from(paymentTypes)
		.orderBy(asc(paymentTypes.position), asc(paymentTypes.label))
		.all();
}

async function getPay(db: CoreDb, id: string): Promise<PayRow> {
	const row = await db.select().from(paymentTypes).where(eq(paymentTypes.id, id)).get();
	if (!row) throw new ValidationError({ paymentType: 'Payment type not found' });
	return row;
}

export async function listPaymentTypes(
	db: CoreDb,
	opts: { includeArchived?: boolean } = {}
): Promise<PaymentType[]> {
	return (await payRows(db))
		.filter((r) => opts.includeArchived || r.archivedAt === null)
		.map(toPay);
}

export async function savePaymentType(
	db: CoreDb,
	input: { id?: string; label: string; isCash: boolean }
): Promise<PaymentType> {
	const label = cleanLabel(input.label);
	const rows = await payRows(db);
	const clash = rows.find(
		(r) => r.archivedAt === null && r.id !== input.id && key(r.label) === key(label)
	);
	if (clash) throw new ValidationError({ label: 'A payment type already has this name' });
	if (input.id) {
		await getPay(db, input.id);
		await db
			.update(paymentTypes)
			.set({ label, isCash: !!input.isCash })
			.where(eq(paymentTypes.id, input.id))
			.run();
		return toPay(await getPay(db, input.id));
	}
	const id = newId('payment-type');
	const position = Math.max(-1, ...rows.map((r) => r.position)) + 1;
	await db.insert(paymentTypes).values({ id, label, position, isCash: !!input.isCash }).run();
	return toPay(await getPay(db, id));
}

export async function archivePaymentType(db: CoreDb, id: string): Promise<void> {
	await getPay(db, id);
	await db.update(paymentTypes).set({ archivedAt: clock() }).where(eq(paymentTypes.id, id)).run();
}

export async function restorePaymentType(db: CoreDb, id: string): Promise<void> {
	const row = await getPay(db, id);
	const clash = (await payRows(db)).find(
		(r) => r.archivedAt === null && r.id !== id && key(r.label) === key(row.label)
	);
	if (clash) throw new ValidationError({ label: 'A payment type already has this name' });
	await db.update(paymentTypes).set({ archivedAt: null }).where(eq(paymentTypes.id, id)).run();
}

export async function movePaymentType(db: CoreDb, id: string, dir: -1 | 1): Promise<void> {
	await withTransaction(db, async (t) => {
		await movePosition(
			await payRows(t),
			id,
			dir,
			async (rowId, position) =>
				await t.update(paymentTypes).set({ position }).where(eq(paymentTypes.id, rowId)).run()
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

async function discRows(db: CoreDb): Promise<DiscRow[]> {
	return await db
		.select()
		.from(savedDiscounts)
		.orderBy(asc(savedDiscounts.position), asc(savedDiscounts.label))
		.all();
}

async function getDisc(db: CoreDb, id: string): Promise<DiscRow> {
	const row = await db.select().from(savedDiscounts).where(eq(savedDiscounts.id, id)).get();
	if (!row) throw new ValidationError({ discount: 'Saved discount not found' });
	return row;
}

export async function listSavedDiscounts(
	db: CoreDb,
	opts: { includeArchived?: boolean } = {}
): Promise<SavedDiscount[]> {
	return (await discRows(db))
		.filter((r) => opts.includeArchived || r.archivedAt === null)
		.map(toDisc);
}

export async function saveSavedDiscount(
	db: CoreDb,
	input: { id?: string; label: string; kind: 'percent' | 'amount'; value: number }
): Promise<SavedDiscount> {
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
	const rows = await discRows(db);
	const clash = rows.find(
		(r) => r.archivedAt === null && r.id !== input.id && key(r.label) === key(label)
	);
	if (clash) throw new ValidationError({ label: 'A saved discount already has this name' });
	if (input.id) {
		await getDisc(db, input.id);
		await db
			.update(savedDiscounts)
			.set({ label, kind, value })
			.where(eq(savedDiscounts.id, input.id))
			.run();
		return toDisc(await getDisc(db, input.id));
	}
	const id = newId('saved-discount');
	const position = Math.max(-1, ...rows.map((r) => r.position)) + 1;
	await db.insert(savedDiscounts).values({ id, label, kind, value, position }).run();
	return toDisc(await getDisc(db, id));
}

export async function archiveSavedDiscount(db: CoreDb, id: string): Promise<void> {
	await getDisc(db, id);
	await db
		.update(savedDiscounts)
		.set({ archivedAt: clock() })
		.where(eq(savedDiscounts.id, id))
		.run();
}

export async function restoreSavedDiscount(db: CoreDb, id: string): Promise<void> {
	const row = await getDisc(db, id);
	const clash = (await discRows(db)).find(
		(r) => r.archivedAt === null && r.id !== id && key(r.label) === key(row.label)
	);
	if (clash) throw new ValidationError({ label: 'A saved discount already has this name' });
	await db.update(savedDiscounts).set({ archivedAt: null }).where(eq(savedDiscounts.id, id)).run();
}

export async function moveSavedDiscount(db: CoreDb, id: string, dir: -1 | 1): Promise<void> {
	await withTransaction(db, async (t) => {
		await movePosition(
			await discRows(t),
			id,
			dir,
			async (rowId, position) =>
				await t.update(savedDiscounts).set({ position }).where(eq(savedDiscounts.id, rowId)).run()
		);
	});
}
