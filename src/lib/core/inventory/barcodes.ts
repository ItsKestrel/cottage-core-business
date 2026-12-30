import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { BAD_BARCODE, normalizeBarcode } from '../../barcodes';
import type { CoreDb } from '../db/types';
import { withTransaction } from '../db/transaction';
import { items, packageBarcodes, packages } from '../db/schema';
import { ValidationError } from '../errors';
import { getSettings } from '../settings';
import { lookupBarcodeName } from './openfoodfacts';
import { clock } from '../action-scope';

export type BarcodeHit = { code: string; packageId: string; itemId: string };

const activeHits = (db: CoreDb, code?: string) =>
	db
		.select({ code: packageBarcodes.code, packageId: packages.id, itemId: items.id })
		.from(packageBarcodes)
		.innerJoin(packages, eq(packages.id, packageBarcodes.packageId))
		.innerJoin(items, eq(items.id, packages.itemId))
		.where(
			and(
				isNull(packages.archivedAt),
				isNull(items.archivedAt),
				code === undefined ? undefined : eq(packageBarcodes.code, code)
			)
		);

/** Look up a canonical code. Only codes on an active package of an active item match. */
export async function findByBarcode(db: CoreDb, code: string): Promise<BarcodeHit | null> {
	return (await activeHits(db, code).get()) ?? null;
}

export async function barcodeMap(db: CoreDb): Promise<BarcodeHit[]> {
	return await activeHits(db)
		.orderBy(asc(packageBarcodes.createdAt), asc(packageBarcodes.code))
		.all();
}

/** "This barcode is already on <item>, <package>" when another active package owns the code. */
export async function barcodeOwnerMessage(
	db: CoreDb,
	code: string,
	exceptPackageId?: string
): Promise<string | null> {
	const hit = await findByBarcode(db, code);
	if (!hit || hit.packageId === exceptPackageId) return null;
	const row = await db
		.select({ name: items.name, label: packages.label })
		.from(packages)
		.innerJoin(items, eq(items.id, packages.itemId))
		.where(eq(packages.id, hit.packageId))
		.get();
	return row ? `This barcode is already on ${row.name}, ${row.label}` : null;
}

export async function attachBarcode(db: CoreDb, packageId: string, raw: string): Promise<string> {
	const code = normalizeBarcode(raw);
	if (!code) throw new ValidationError({ barcode: BAD_BARCODE });
	await withTransaction(db, async (t) => {
		const pkg = await t
			.select({ id: packages.id, kind: items.kind })
			.from(packages)
			.innerJoin(items, eq(items.id, packages.itemId))
			.where(and(eq(packages.id, packageId), isNull(packages.archivedAt), isNull(items.archivedAt)))
			.get();
		if (!pkg) throw new ValidationError({ barcode: 'Package not found' });
		if (pkg.kind === 'made') throw new ValidationError({ barcode: 'Made items have no packages' });
		const owner = await barcodeOwnerMessage(t, code, packageId);
		if (owner) throw new ValidationError({ barcode: owner });
		const existing = await t
			.select()
			.from(packageBarcodes)
			.where(eq(packageBarcodes.code, code))
			.get();
		if (existing?.packageId === packageId) return;
		// Any remaining row belongs to an archived package or item: move it.
		if (existing) await t.delete(packageBarcodes).where(eq(packageBarcodes.code, code)).run();
		await t.insert(packageBarcodes).values({ code, packageId, createdAt: clock() }).run();
	});
	return code;
}

/** Barcodes are lookup keys, not records, so this is a hard delete. */
export async function detachBarcode(db: CoreDb, packageId: string, code: string): Promise<void> {
	await db
		.delete(packageBarcodes)
		.where(and(eq(packageBarcodes.code, code), eq(packageBarcodes.packageId, packageId)))
		.run();
}

export async function barcodesFor(
	db: CoreDb,
	packageIds: string[]
): Promise<Map<string, string[]>> {
	const out = new Map<string, string[]>();
	if (!packageIds.length) return out;
	const rows = await db
		.select()
		.from(packageBarcodes)
		.where(inArray(packageBarcodes.packageId, packageIds))
		.orderBy(asc(packageBarcodes.createdAt), asc(packageBarcodes.code))
		.all();
	for (const r of rows) {
		const list = out.get(r.packageId);
		if (list) list.push(r.code);
		else out.set(r.packageId, [r.code]);
	}
	return out;
}

export type KnownBarcode = { itemId: string; itemName: string; packageLabel: string };

/** The active item and package that own a normalised code, or null. */
export async function knownBarcode(db: CoreDb, code: string): Promise<KnownBarcode | null> {
	const row = await db
		.select({ itemId: items.id, itemName: items.name, packageLabel: packages.label })
		.from(packageBarcodes)
		.innerJoin(packages, eq(packages.id, packageBarcodes.packageId))
		.innerJoin(items, eq(items.id, packages.itemId))
		.where(
			and(eq(packageBarcodes.code, code), isNull(packages.archivedAt), isNull(items.archivedAt))
		)
		.get();
	return row ?? null;
}

export type BarcodeScan = { code: string | null; known: KnownBarcode | null; lookUp: boolean };
export type BarcodeAnswer = {
	code: string | null;
	known: KnownBarcode | null;
	name: string | null;
};

/**
 * The database part of a scan: the normalised code, the stock item it belongs to, and whether
 * its name should be looked up.
 */
export async function barcodeScan(
	db: CoreDb,
	raw: string,
	opts: { lookup?: boolean } = {}
): Promise<BarcodeScan> {
	const code = normalizeBarcode(raw);
	if (!code) return { code: null, known: null, lookUp: false };
	const known = await knownBarcode(db, code);
	const lookUp = !known && opts.lookup !== false && !!(await getSettings(db))?.barcodeLookup;
	return { code, known, lookUp };
}

/** The network part of a scan: the looked-up name, when the scan asks for one. No database. */
export async function scanAnswer(
	scan: BarcodeScan,
	fetch: typeof globalThis.fetch
): Promise<BarcodeAnswer> {
	const name = scan.lookUp && scan.code ? await lookupBarcodeName(scan.code, { fetch }) : null;
	return { code: scan.code, known: scan.known, name };
}

/** Everything a scan needs: the normalised code, the stock item it belongs to, or a looked-up name. */
export async function barcodeAnswer(
	db: CoreDb,
	raw: string,
	fetch: typeof globalThis.fetch,
	opts: { lookup?: boolean } = {}
): Promise<BarcodeAnswer> {
	return scanAnswer(await barcodeScan(db, raw, opts), fetch);
}
