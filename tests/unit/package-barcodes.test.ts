import { packages } from '../../src/lib/core/db/schema';
import {
	addPackage,
	archiveItem,
	archivePackage,
	createItem
} from '../../src/lib/core/inventory/items';
import {
	attachBarcode,
	barcodeMap,
	barcodeOwnerMessage,
	barcodesFor,
	detachBarcode,
	findByBarcode,
	knownBarcode
} from '../../src/lib/core/inventory/barcodes';
import { openTestDb } from './helpers/db';
import type { CoreDb } from '../../src/lib/core/db/types';

let db: CoreDb;
let flour: Awaited<ReturnType<typeof createItem>>;
let pkg: Awaited<ReturnType<typeof addPackage>>;
let sack: Awaited<ReturnType<typeof addPackage>>;

beforeEach(async () => {
	db = await openTestDb();
	flour = await createItem(db, {
		name: 'Flour',
		kind: 'ingredient',
		category: 'Dry',
		dimension: 'mass',
		displayUnit: 'lb',
		minimum: 0
	});
	pkg = await addPackage(db, flour.id, { size: 5, unit: 'lb' });
	sack = await addPackage(db, flour.id, { size: 25, unit: 'lb' });
});

it('attaches a normalized code and finds it', async () => {
	expect(await attachBarcode(db, pkg.id, '036000291452')).toBe('0036000291452');
	expect(await findByBarcode(db, '0036000291452')).toEqual({
		code: '0036000291452',
		packageId: pkg.id,
		itemId: flour.id
	});
	expect(await attachBarcode(db, pkg.id, '0036000291452')).toBe('0036000291452'); // no-op, no throw
});
it('refuses a code owned by another active package', async () => {
	await attachBarcode(db, pkg.id, '4006381333931');
	await expect(attachBarcode(db, sack.id, '4006381333931')).rejects.toThrow(
		expect.objectContaining({ fields: { barcode: 'This barcode is already on Flour, 5 lb' } })
	);
	expect(await barcodeOwnerMessage(db, '4006381333931')).toBe(
		'This barcode is already on Flour, 5 lb'
	);
	expect(await barcodeOwnerMessage(db, '4006381333931', pkg.id)).toBeNull();
	expect(await barcodeOwnerMessage(db, '96385074')).toBeNull();
});
it('frees codes of archived packages and items', async () => {
	await attachBarcode(db, pkg.id, '4006381333931');
	await archivePackage(db, pkg.id);
	expect(await findByBarcode(db, '4006381333931')).toBeNull();
	expect(await barcodeMap(db)).toEqual([]);
	await attachBarcode(db, sack.id, '4006381333931');
	expect((await findByBarcode(db, '4006381333931'))?.packageId).toBe(sack.id);
	await archiveItem(db, flour.id);
	expect(await findByBarcode(db, '4006381333931')).toBeNull();
});
it('rejects a bad code and an unknown package', async () => {
	await expect(attachBarcode(db, pkg.id, '036000291453')).rejects.toThrow(
		expect.objectContaining({ fields: { barcode: "That barcode didn't read right - try again" } })
	);
	await expect(attachBarcode(db, 'nope', '96385074')).rejects.toThrow(
		expect.objectContaining({ fields: { barcode: 'Package not found' } })
	);
	await archivePackage(db, sack.id);
	await expect(attachBarcode(db, sack.id, '96385074')).rejects.toThrow(
		expect.objectContaining({ fields: { barcode: 'Package not found' } })
	);
});
it('detaches only from its own package', async () => {
	await attachBarcode(db, pkg.id, '96385074');
	await detachBarcode(db, sack.id, '96385074');
	expect(await findByBarcode(db, '96385074')).not.toBeNull();
	await detachBarcode(db, pkg.id, '96385074');
	expect(await findByBarcode(db, '96385074')).toBeNull();
});
it('lists codes per package in attach order', async () => {
	await attachBarcode(db, pkg.id, '4006381333931');
	await attachBarcode(db, pkg.id, '96385074');
	const m = await barcodesFor(db, [pkg.id, sack.id]);
	expect(m.get(pkg.id)).toEqual(['4006381333931', '96385074']);
	expect(m.get(sack.id)).toBeUndefined();
	expect((await barcodesFor(db, [])).size).toBe(0);
	expect(await barcodeMap(db)).toHaveLength(2);
});

it('refuses a barcode on a made item', async () => {
	const m = await createItem(db, {
		name: 'Cookies',
		kind: 'made',
		dimension: 'batch',
		displayUnit: 'batch'
	});
	// Made items have no packages, so force a stray one in.
	await db
		.insert(packages)
		.values({ id: 'stray', itemId: m.id, label: 'x', sizeBase: 1, createdAt: 1 })
		.run();
	await expect(attachBarcode(db, 'stray', '036000291452')).rejects.toThrow(
		'Made items have no packages'
	);
});

describe('knownBarcode', () => {
	it('finds an active item package by code', async () => {
		await attachBarcode(db, pkg.id, '4006381333931');
		expect(await knownBarcode(db, '4006381333931')).toEqual({
			itemId: flour.id,
			itemName: 'Flour',
			packageLabel: '5 lb'
		});
		expect(await knownBarcode(db, '96385074')).toBeNull();
	});
	it('returns null once the package is archived', async () => {
		await attachBarcode(db, pkg.id, '4006381333931');
		await archivePackage(db, pkg.id);
		expect(await knownBarcode(db, '4006381333931')).toBeNull();
	});
	it('returns null once the item is archived', async () => {
		await attachBarcode(db, pkg.id, '4006381333931');
		await archiveItem(db, flour.id);
		expect(await knownBarcode(db, '4006381333931')).toBeNull();
	});
});
