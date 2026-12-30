// One use of every action, by its key in RULES, with what it needs done first.
import { and, eq, isNull } from 'drizzle-orm';
import type { SQLiteTable } from 'drizzle-orm/sqlite-core';
import {
	packageBarcodes,
	customers,
	eventSupplies,
	expenseCategories,
	expenses,
	lots,
	makeSessions,
	orderExtras,
	orderPayments,
	packages,
	packs,
	productMovements,
	recipeLines,
	stockMovements
} from '../../../src/lib/core/db/schema';
import { getRecipe, toDraft } from '../../../src/lib/core/recipes/recipes';
import { rowValues } from '../../../src/lib/core/events/form';
import { getEvent } from '../../../src/lib/core/events/events';
import type { SyncOp } from '../../../src/lib/sync-ops';
import { recordForm } from '../../../src/lib/sync/records';
import type { Fields, RecordRef } from '../../../src/lib/sync/types';
import { ingDraft, recipeDraft, stageDraft } from '../recipe-fixtures';
import { DAY, jpg, ymd, type Business } from './business';
import type { TestDevice } from './sync-device';

export type Scenario = (d: TestDevice, b: Business) => Promise<void>;

/** The newest row of a table on the device. */
async function last<T extends SQLiteTable>(d: TestDevice, table: T): Promise<T['$inferSelect']> {
	const rows = await d.db
		.select()
		.from(table as SQLiteTable)
		.all();
	return rows.at(-1) as T['$inferSelect'];
}
/** What the edit form would post, with some of it changed. */
async function edited(d: TestDevice, ref: RecordRef, change: Record<string, string>) {
	const { fields } = (await recordForm(d.db, d.files, ref))!;
	const have = new Set(fields.map(([k]) => k));
	return [
		...fields.map(([k, v]): [string, string] => [k, change[k] ?? v]),
		...Object.entries(change).filter(([k]) => !have.has(k))
	] as Fields;
}
const today = () => ymd(Date.now());
const madeId = (d: TestDevice, label: string): string => {
	for (const a of [...d.queue].reverse())
		for (const [slot, ids] of Object.entries(a.made))
			if (slot === label || slot.startsWith(`${label}:`)) return ids[0];
	throw new Error(`No ${label} was made`);
};

const newItem = (name: string, more: Fields = []): Fields => [
	['name', name],
	['kind', 'ingredient'],
	['dimension', 'mass'],
	['displayUnit', 'g'],
	...more
];
export const orderFields = (b: Business, customer: string): Fields => [
	['customerName', customer],
	['customerPhone', '555 0101'],
	['dueDate', ymd(Date.now() + 3 * DAY)],
	['fulfilment', 'pickup'],
	['discountKind', 'percent'],
	['discountValue', '10'],
	['status', 'confirmed'],
	...(
		[
			['product', b.cookieBox, 'Cookie box', '2', '', '', '1'],
			['custom', '', 'Wedding cake', '1', '90', b.cookies, '0']
		] as const
	).flatMap(([kind, productId, description, qty, price, recipeId, taxable]): Fields => [
		['line.id', ''],
		['line.kind', kind],
		['line.productId', productId],
		['line.description', description],
		['line.qty', qty],
		['line.price', price],
		['line.recipeId', recipeId],
		['line.roughCost', ''],
		['line.taxable', taxable]
	])
];
/** Dough in the fridge. */
async function dough(d: TestDevice, b: Business, amount = '4') {
	await d.act(`/inventory/${b.doughItem}?/onHand`, [
		['qty', amount],
		['cost', '8'],
		['location', 'fridge'],
		['date', '']
	]);
	return madeId(d, 'lot');
}
async function cookies(d: TestDevice, b: Business) {
	await d.act(`/inventory/${b.cookieItem}?/onHand`, [
		['qty', '24'],
		['cost', '6'],
		['location', 'pantry'],
		['date', '']
	]);
}
async function pack(d: TestDevice, b: Business) {
	await cookies(d, b);
	await d.act(`/package/${b.cookieBox}?/pack`, [
		['packs', '3'],
		['location', 'fresh']
	]);
}
async function stage(d: TestDevice, recipeId: string) {
	return (await getRecipe(d.db, recipeId))!.stages[0].id;
}
async function makeDough(d: TestDevice, b: Business) {
	await d.act(`/make/${b.dough}/session?/save&from=scratch&batches=2`, [
		['stop', await stage(d, b.dough)],
		['count', '2'],
		['location', 'freezer']
	]);
}
const pay = (d: TestDevice, b: Business) =>
	d.act(`/orders/${b.order}?/pay`, [
		['kind', 'deposit'],
		['amount', '10'],
		['paymentTypeId', 'pay-card'],
		['paidOn', today()]
	]);
const stock = (d: TestDevice, b: Business, qty = '12') =>
	d.act(`/products/${b.cookieBox}?/addStock`, [
		['qty', qty],
		['cost', '1.50'],
		['date', '']
	]);
const expense: Fields = [
	['spentOn', ''],
	['amount', ''],
	['payee', 'Corner Shop'],
	['paymentMethod', 'card'],
	['adjustment', '1'],
	['categoryId', '']
];
async function buy(d: TestDevice, b: Business) {
	const lines = [
		{
			kind: 'stock',
			itemId: b.flour,
			newPackage: { size: '5', unit: 'kg' },
			count: '2',
			price: '6',
			barcodes: ['012345678905']
		},
		{
			kind: 'stock',
			newItem: { name: 'Vanilla', kind: 'ingredient' },
			newPackage: { size: '100', unit: 'ml' },
			count: '1',
			price: '9'
		},
		{ kind: 'resale', productId: b.cookieBox, count: '2', price: '3' }
	];
	await d.act(
		'/expenses/new',
		expense
			.map(([k, v]): [string, string] => [k, k === 'spentOn' ? today() : v])
			.concat([['linesJson', JSON.stringify(lines)]]),
		{ sent: { receipt: jpg(5) } }
	);
}
const addPackage = (d: TestDevice, b: Business, barcode = '') =>
	d.act(`/inventory/${b.flour}?/addPackage`, [
		['size', '1'],
		['unit', 'kg'],
		['label', 'Bag'],
		['barcode', barcode]
	]);
/** Adds one of something in Settings; answers with its id. */
async function setting(d: TestDevice, url: string, fields: Fields, label: string) {
	await d.act(url, fields);
	return madeId(d, label);
}
const expenseCategory = (d: TestDevice) =>
	setting(d, '/settings/categories?/add', [['name', 'Parking']], 'expense-category');
const recipeCategory = (d: TestDevice) =>
	setting(d, '/settings/recipe-categories?/add', [['name', 'Pies']], 'recipe-category');
const paymentType = (d: TestDevice) =>
	setting(d, '/settings/payment-types?/addPayment', [['label', 'Tap']], 'payment-type');
const discount = (d: TestDevice) =>
	setting(
		d,
		'/settings/discounts?/addDiscount',
		[
			['label', 'Monday'],
			['amount', '$2.00']
		],
		'saved-discount'
	);
const variant = async (d: TestDevice, b: Business) => {
	await d.act(`/inventory/${b.egg}?/addVariant`, [
		['name', 'Egg white'],
		['unit', 'g'],
		['gives', '33']
	]);
	return madeId(d, 'item-variant');
};
const supply = async (d: TestDevice) => (await last(d, eventSupplies)).id;
const later = () => Date.now() + 100;

const PRODUCT = (b: Business, name: string): Fields => [
	['name', name],
	['price', '9.50'],
	['taxable', 'on'],
	['forSale', 'on'],
	['sortOrder', '3'],
	['color', ''],
	[
		'lines',
		JSON.stringify([
			{ key: 'a', kind: 'content', itemId: b.cookieItem, amount: '12', unit: 'each', newName: '' },
			{ key: 'b', kind: 'packaging', itemId: '__new', amount: '1', unit: 'each', newName: 'Ribbon' }
		])
	]
];

export const saleOp = (b: Business, id: string, occurredAt: number): SyncOp => ({
	kind: 'sale',
	id,
	occurredAt,
	eventId: null,
	paymentTypeId: 'pay-cash',
	cashReceivedCents: 2000,
	saleDiscount: { kind: 'percent', bps: 1000 },
	tax: { mode: 'added', rateBps: 700 },
	lines: [
		{
			kind: 'product',
			productId: b.cookieBox,
			qty: 2,
			listPriceCents: 600,
			taxable: true,
			discount: null
		}
	]
});

export const SCENARIOS: Record<string, Scenario> = {
	'/(app)/events/new?/default': async (d) => {
		await d.act('/events/new', [
			['name', 'Fair'],
			['date', ymd(Date.now() + 9 * DAY)],
			['startTime', '09:00'],
			['endTime', '14:00'],
			['location', 'Park'],
			['boothFee', '25'],
			['taxRatePercent', '5'],
			['notes', 'Bring a table']
		]);
	},
	'/(app)/events/[id]/edit?/default': async (d, b) => {
		const values = rowValues((await getEvent(d.db, b.market))!);
		await d.act(`/events/${b.market}/edit`, Object.entries({ ...values, notes: 'Early' }));
	},
	'/(app)/events/[id]?/addSupply': async (d, b) => {
		await d.act(`/events/${b.market}?/addSupply`, [
			['itemId', b.box],
			['containers', '1'],
			['qtyEach', '20'],
			['unit', 'each']
		]);
	},
	'/(app)/events/[id]?/editSupply': async (d, b) => {
		await d.act(
			`/events/${b.market}?/editSupply`,
			await edited(d, { kind: 'event-supply', id: await supply(d) }, { containers: '3' })
		);
	},
	'/(app)/events/[id]?/removeSupply': async (d, b) => {
		await d.act(`/events/${b.market}?/removeSupply`, [['supplyId', await supply(d)]]);
	},
	'/(app)/events/[id]?/takeSupplies': async (d, b) => {
		await d.act(`/events/${b.market}?/takeSupplies`);
	},
	'/(app)/events/[id]?/cameBack': async (d, b) => {
		await d.act(`/events/${b.market}?/takeSupplies`);
		for (const q of ['2', '3'])
			await d.act(`/events/${b.market}?/cameBack`, [
				['supplyId', await supply(d)],
				['q0', '4'],
				['q1', q]
			]);
	},
	'/(app)/events/[id]?/boothFee': async (d, b) => {
		const values = rowValues((await getEvent(d.db, b.market))!);
		await d.act(`/events/${b.market}/edit`, Object.entries({ ...values, boothFee: '30' }));
		await d.act(`/events/${b.market}?/boothFee`);
	},
	'/(app)/events/[id]?/setQty': async (d, b) => {
		await d.act(`/events/${b.market}?/setQty`, [
			['product', b.cookieBox],
			['qty', '15']
		]);
	},
	'/(app)/events/[id]?/copyLast': async (d, b) => {
		await d.act('/events/new', [
			['name', 'Market'],
			['date', ymd(Date.now() + 8 * DAY)]
		]);
		await d.act(`/events/${madeId(d, 'event')}?/copyLast`);
		await d.act(`/events/${b.market}?/copyLast`);
	},
	'/(app)/events/[id]?/till': async (d, b) => {
		await d.act(`/events/${b.market}?/till`, [
			['start', '100'],
			['counted', '']
		]);
		await d.act(`/events/${b.market}?/till`, [
			['start', '100'],
			['startWas', '100'],
			['counted', '250.50']
		]);
	},
	'/(app)/events/[id]?/archive': async (d, b) => {
		await d.act(`/events/${b.market}?/archive`);
	},

	'/(app)/expenses/new?/default': async (d, b) => {
		await buy(d, b);
		// Corrected: the first is voided and its photo goes with the new one.
		const first = await last(d, expenses);
		await d.act('/expenses/new', [
			['spentOn', today()],
			['amount', '12'],
			['payee', 'corner shop'],
			['adjustment', ''],
			['categoryId', (await d.db.select().from(expenseCategories).get())!.id],
			['replaces', first.id],
			['replaceReason', 'Wrong amount']
		]);
	},
	'/(app)/expenses/[id]?/void': async (d, b) => {
		await buy(d, b);
		await d.act(`/expenses/${madeId(d, 'expense')}?/void`, [['reason', 'Twice']]);
	},

	'/(app)/inventory/count?/save': async (d, b) => {
		await d.act('/inventory/count?/save', [
			['reason', ''],
			['date', ''],
			[`count:${b.flour}`, '9000'],
			[`count:${b.egg}`, '60'],
			[`count:${b.doughItem}`, '2']
		]);
	},
	'/(app)/inventory/import?/confirm': async (d) => {
		await d.act('/inventory/import?/confirm', [
			['csv', 'name,package size,unit,cost,on hand\nSalt,1,kg,2,500\nFlour,5,kg,8,']
		]);
	},
	'/(app)/inventory/new?/default': async (d) => {
		await d.act(
			'/inventory/new',
			newItem('Cocoa', [
				['onHand', '500'],
				['cost', '0.02'],
				['minimum', '100'],
				['barcode', '036000291452'],
				['packageSize', '250'],
				['packageUnit', 'g']
			])
		);
	},
	'/(app)/inventory/[id]/edit?/save': async (d, b) => {
		await d.act(
			`/inventory/${b.flour}/edit?/save`,
			await edited(d, { kind: 'item', id: b.flour }, { name: 'Bread flour', minimum: '500' })
		);
	},
	'/(app)/inventory/[id]/edit?/changeMeasure': async (d, b) => {
		await addPackage(d, b);
		await d.act(`/inventory/${b.flour}/edit?/changeMeasure`, [
			['dimension', 'volume'],
			['gramsPerCup', '120']
		]);
	},
	'/(app)/inventory/[id]/edit?/archive': async (d, b) => {
		await d.act(`/inventory/${b.napkin}/edit?/archive`);
	},
	'/(app)/inventory/[id]/edit?/restore': async (d, b) => {
		await d.act(`/inventory/${b.napkin}/edit?/archive`);
		await d.act(`/inventory/${b.napkin}/edit?/restore`);
	},
	'/(app)/inventory/[id]?/packageSize': async (d) => {
		await d.act('/inventory/new', newItem('Honey'));
		const id = madeId(d, 'item');
		await d.act(`/inventory/${id}?/addPackage`, [
			['size', '340'],
			['unit', 'g'],
			['label', '']
		]);
		await d.act(`/inventory/${id}/edit?/changeMeasure`, [['dimension', 'count']]);
		await d.act(`/inventory/${id}?/packageSize`, [
			['packageId', madeId(d, 'package')],
			['size', '1']
		]);
	},
	'/(app)/inventory/[id]?/addPackage': async (d, b) => {
		await addPackage(d, b, '036000291452');
	},
	'/(app)/inventory/[id]?/addVariant': async (d, b) => {
		await variant(d, b);
	},
	'/(app)/inventory/[id]?/editVariant': async (d, b) => {
		await d.act(
			`/inventory/${b.egg}?/editVariant`,
			await edited(d, { kind: 'item-variant', id: b.yolk }, { gives: '2' })
		);
	},
	'/(app)/inventory/[id]?/archiveVariant': async (d, b) => {
		await d.act(`/inventory/${b.egg}?/archiveVariant`, [['variantId', await variant(d, b)]]);
	},
	'/(app)/inventory/[id]?/restoreVariant': async (d, b) => {
		const id = await variant(d, b);
		await d.act(`/inventory/${b.egg}?/archiveVariant`, [['variantId', id]]);
		await d.act(`/inventory/${b.egg}?/restoreVariant`, [['variantId', id]]);
	},
	'/(app)/inventory/[id]?/archivePackage': async (d, b) => {
		await addPackage(d, b);
		await d.act(`/inventory/${b.flour}?/archivePackage`, [['id', madeId(d, 'package')]]);
	},
	'/(app)/inventory/[id]?/addBarcode': async (d, b) => {
		await addPackage(d, b);
		await d.act(`/inventory/${b.flour}?/addBarcode`, [
			['packageId', madeId(d, 'package')],
			['barcode', '012345678905']
		]);
	},
	'/(app)/inventory/[id]?/removeBarcode': async (d, b) => {
		await addPackage(d, b, '012345678905');
		await d.act(`/inventory/${b.flour}?/removeBarcode`, [
			['packageId', (await last(d, packages)).id],
			['code', (await last(d, packageBarcodes)).code]
		]);
	},
	'/(app)/inventory/[id]?/opening': async (d, b) => {
		await d.act(`/inventory/${b.flour}?/opening`, [
			['qty', '2'],
			['unit', 'kg'],
			['cost', '3'],
			['date', ymd(Date.now() - 2 * DAY)]
		]);
	},
	'/(app)/inventory/[id]?/setCost': async (d, b) => {
		await d.act(`/inventory/${b.flour}?/setCost`, [['cost', '0.02']]);
	},
	'/(app)/inventory/[id]?/onHand': async (d, b) => {
		await dough(d, b);
	},
	'/(app)/inventory/[id]?/moveLot': async (d, b) => {
		await d.act(`/inventory/${b.doughItem}?/moveLot`, [
			['lotId', await dough(d, b)],
			['to', 'freezer'],
			['date', '']
		]);
	},
	'/(app)/inventory/[id]?/countLot': async (d, b) => {
		await d.act(`/inventory/${b.doughItem}?/countLot`, [
			['lotId', await dough(d, b)],
			['qty', '3'],
			['date', '']
		]);
	},
	'/(app)/inventory/[id]?/toss': async (d, b) => {
		await d.act(`/inventory/${b.doughItem}?/toss`, [
			['lotId', await dough(d, b)],
			['reason', 'Dropped'],
			['date', '']
		]);
	},
	'/(app)/inventory/[id]?/giveAway': async (d, b) => {
		await d.act(`/inventory/${b.doughItem}?/giveAway`, [
			['lotId', await dough(d, b)],
			['reason', 'Neighbour'],
			['date', '']
		]);
	},
	'/(app)/inventory/[id]?/returnLot': async (d, b) => {
		// A kit: weighed out and stored, so it can go back.
		const kit = recipeDraft({
			name: 'Cake',
			stages: [
				stageDraft({ key: 's1', name: 'Kit', kit: true, unit: 'batch' }),
				stageDraft({ key: 's2', name: 'Bake' })
			],
			lines: [ingDraft(b.flour, { key: 'l1', amount: '300' })]
		});
		await d.act('/recipes/new', [['recipeJson', JSON.stringify(kit)]]);
		const id = madeId(d, 'recipe');
		const r = (await getRecipe(d.db, id))!;
		await d.act(`/make/${id}/session?/save&from=scratch&batches=1`, [
			['stop', r.stages[0].id],
			['count', '1'],
			['location', 'pantry']
		]);
		await d.act(`/inventory/${r.stages[0].outputItem!.id}?/returnLot`, [
			['lotId', madeId(d, 'lot')],
			['date', '']
		]);
	},
	'/(app)/inventory/[id]?/undoClose': async (d, b) => {
		const lotId = await dough(d, b);
		await d.act(`/inventory/${b.doughItem}?/toss`, [
			['lotId', lotId],
			['reason', 'Dropped'],
			['date', '']
		]);
		await d.act(`/inventory/${b.doughItem}?/undoClose`, [
			['lotId', lotId],
			['reason', 'Wrong one']
		]);
	},
	'/(app)/inventory/[id]?/void': async (d, b) => {
		await d.act(`/inventory/${b.flour}?/opening`, [
			['qty', '2'],
			['unit', 'kg'],
			['cost', '3'],
			['date', '']
		]);
		const id = madeId(d, 'stock-movement');
		await d.act(`/inventory/${b.flour}?/void`, [
			['id', id],
			['reason', 'Twice']
		]);
		if (
			!(await d.db.select().from(stockMovements).where(eq(stockMovements.id, id)).get())!.voidedAt
		)
			throw new Error('Not voided');
	},

	'/(app)/orders/new?/default': async (d, b) => {
		await d.act('/orders/new', orderFields(b, 'Alex'));
		await d.act('/orders/new', orderFields(b, 'robin'));
		if ((await d.db.select().from(customers).all()).length !== 2) throw new Error('Two Robins');
	},
	'/(app)/orders/[id]/edit?/default': async (d, b) => {
		await d.act('/orders/new', orderFields(b, 'Alex'));
		const id = madeId(d, 'order');
		await d.act(
			`/orders/${id}/edit`,
			await edited(d, { kind: 'order', id }, { notes: 'No nuts', customerPhone: '555 0199' })
		);
	},
	'/(app)/orders/[id]?/addExtra': async (d, b) => {
		await d.act(`/orders/${b.order}?/addExtra`, [
			['itemId', b.napkin],
			['qty', '10'],
			['unit', 'each']
		]);
	},
	'/(app)/orders/[id]?/removeExtra': async (d, b) => {
		await d.act(`/orders/${b.order}?/addExtra`, [
			['itemId', b.napkin],
			['qty', '10'],
			['unit', 'each']
		]);
		await d.act(`/orders/${b.order}?/removeExtra`, [['extraId', (await last(d, orderExtras)).id]]);
	},
	'/(app)/orders/[id]?/status': async (d, b) => {
		await d.act(`/orders/${b.order}?/status`, [['status', 'ready']]);
	},
	'/(app)/orders/[id]?/setAside': async (d, b) => {
		await stock(d, b);
		await d.act(`/orders/${b.order}?/setAside`, [
			['lineId', b.line],
			['qty', '1']
		]);
	},
	'/(app)/orders/[id]?/batches': async (d, b) => {
		await d.act(`/orders/${b.order}?/batches`, [
			['recipeId', b.cookies],
			['batches', '5']
		]);
	},
	'/(app)/orders/[id]?/pay': async (d, b) => {
		await pay(d, b);
	},
	'/(app)/orders/[id]?/voidPayment': async (d, b) => {
		await pay(d, b);
		await d.act(`/orders/${b.order}?/voidPayment`, [
			['id', (await last(d, orderPayments)).id],
			['reason', 'Bounced']
		]);
	},
	'/(app)/orders/[id]?/pickup': async (d, b) => {
		await d.act(`/orders/${b.order}?/pickup`);
	},
	'/(app)/orders/[id]?/cancel': async (d, b) => {
		await pay(d, b);
		await d.act(`/orders/${b.order}?/cancel`, [
			['refund', 'yes'],
			['amount', '10'],
			['paymentTypeId', 'pay-card']
		]);
	},

	'/(app)/package?/pack': async (d, b) => {
		await cookies(d, b);
		await d.act('/package?/pack', [
			['product', b.cookieBox],
			['packs', '2'],
			['location', 'frozen']
		]);
	},
	'/(app)/package/[productId]?/pack': async (d, b) => {
		await cookies(d, b);
		await d.act(`/package/${b.cookieBox}?/pack`, [
			['packs', '2'],
			['location', 'fresh'],
			['order', b.order],
			['line', b.line]
		]);
	},

	'/(app)/products/new?/default': async (d, b) => {
		await d.act('/products/new', PRODUCT(b, 'Gift box'), { sent: { photo: jpg(4) } });
	},
	'/(app)/products/[id]/edit?/save': async (d, b) => {
		await d.act(
			`/products/${b.cookieBox}/edit?/save`,
			PRODUCT(b, 'Cookie box').filter(([k]) => k !== 'taxable'),
			{ sent: { photo: jpg(6) } }
		);
	},
	'/(app)/products/[id]/edit?/removePhoto': async (d, b) => {
		await d.act(`/products/${b.cookieBox}/edit?/removePhoto`);
	},
	'/(app)/products/[id]/edit?/archive': async (d, b) => {
		await d.act(`/products/${b.cookieBox}/edit?/archive`);
	},
	'/(app)/products/[id]/edit?/restore': async (d, b) => {
		await d.act(`/products/${b.cookieBox}/edit?/archive`);
		await d.act(`/products/${b.cookieBox}/edit?/restore`);
	},
	'/(app)/products/[id]?/forSale': async (d, b) => {
		await d.act(`/products/${b.cookieBox}?/forSale`);
	},
	'/(app)/products/[id]?/freeze': async (d, b) => {
		await stock(d, b);
		await d.act(`/products/${b.cookieBox}?/freeze`, [['qty', '3']]);
	},
	'/(app)/products/[id]?/thaw': async (d, b) => {
		await stock(d, b);
		await d.act(`/products/${b.cookieBox}?/freeze`, [['qty', '3']]);
		await d.act(`/products/${b.cookieBox}?/thaw`, [['qty', '1']]);
	},
	'/(app)/products/[id]?/addStock': async (d, b) => {
		await stock(d, b);
	},
	'/(app)/products/[id]?/voidMove': async (d, b) => {
		await stock(d, b);
		await d.act(`/products/${b.cookieBox}?/voidMove`, [
			['id', (await last(d, productMovements)).id],
			['reason', 'Twice']
		]);
	},
	'/(app)/products/[id]?/counted': async (d, b) => {
		await stock(d, b);
		await d.act(`/products/${b.cookieBox}?/counted`, [
			['fresh', '7'],
			['frozen', '0']
		]);
	},

	'/(app)/recipes/new?/default': async (d, b) => {
		const draft = recipeDraft({
			name: 'Brownies',
			newCategory: 'Bars',
			containers: [{ key: 'c1', name: 'Dry', stage: 's1' }],
			lines: [
				ingDraft(b.flour, { key: 'l1', amount: '200', container: 'c1' }),
				ingDraft(b.doughItem, { key: 'l2', amount: '1', unit: 'batch' })
			],
			steps: [{ key: 'a', stage: 's1', text: 'Bake' }]
		});
		await d.act('/recipes/new', [['recipeJson', JSON.stringify(draft)]]);
	},
	'/(app)/recipes/[id]/edit?/default': async (d, b) => {
		const draft = toDraft((await getRecipe(d.db, b.cookies))!);
		draft.lines.push(ingDraft(b.flour, { key: 'new', amount: '20', stage: draft.stages[0].key }));
		draft.yieldCount = '14';
		await d.act(`/recipes/${b.cookies}/edit`, [['recipeJson', JSON.stringify(draft)]]);
	},
	'/(app)/recipes/[id]?/photo': async (d, b) => {
		await d.act(`/recipes/${b.cookies}?/photo`, [], { sent: { photo: jpg(8) } });
	},
	'/(app)/recipes/[id]?/removePhoto': async (d, b) => {
		await d.act(`/recipes/${b.cookies}?/removePhoto`);
	},
	'/(app)/recipes/[id]?/archive': async (d, b) => {
		await d.act(`/recipes/${b.cookies}?/archive`);
	},
	'/(app)/recipes/[id]?/restore': async (d, b) => {
		await d.act(`/recipes/${b.cookies}?/archive`);
		await d.act(`/recipes/${b.cookies}?/restore`);
	},

	'/(app)/reports/sales/booth?/till': async (d) => {
		await d.act('/reports/sales/booth?/till', [
			['day', today()],
			['start', '50'],
			['counted', '56']
		]);
	},
	'/(app)/reports/sales/booth/[id]?/void': async (d, b) => {
		await d.act(`/reports/sales/booth/${b.sale}?/void`, [['reason', 'Returned']]);
	},
	'/(app)/reports/sales/booth/[id]?/event': async (d, b) => {
		await d.act(`/reports/sales/booth/${b.sale}?/event`, [['eventId', b.market]]);
	},

	'/(app)/sessions/pack/[id]?/void': async (d, b) => {
		await stock(d, b);
		await pack(d, b);
		await d.act(`/sessions/pack/${(await last(d, packs)).id}?/void`, [['reason', 'Oops']]);
	},
	'/(app)/sessions/[id]?/void': async (d, b) => {
		await makeDough(d, b);
		await d.act(`/sessions/${(await last(d, makeSessions)).id}?/void`, [['reason', 'Oops']]);
	},

	'/(app)/settings/business?/business': async (d) => {
		await d.act(
			'/settings/business?/business',
			await edited(d, { kind: 'settings', id: 'business' }, { businessName: 'Crumbs' })
		);
	},
	'/(app)/settings/expenses?/barcodes': async (d) => {
		await d.act('/settings/expenses?/barcodes', [['barcodeLookup', 'on']]);
	},
	'/(app)/settings/money?/tax': async (d) => {
		await d.act('/settings/money?/tax', [
			['taxMode', 'included'],
			['taxRatePercent', '8.25']
		]);
	},
	'/(app)/settings/money?/cost': async (d) => {
		await d.act('/settings/money?/cost', [
			['costWindow', '5'],
			['marginWarningPercent', '40']
		]);
	},
	'/(app)/settings/security?/locks': async (d) => {
		await d.act('/settings/security?/locks', [
			['autoLockMinutes', '30'],
			['bakingLockMinutes', '120']
		]);
	},
	'/(app)/settings/categories?/add': async (d) => {
		await expenseCategory(d);
	},
	'/(app)/settings/categories?/rename': async (d) => {
		await d.act('/settings/categories?/rename', [
			['id', await expenseCategory(d)],
			['name', 'Travel']
		]);
	},
	'/(app)/settings/categories?/archive': async (d) => {
		await d.act('/settings/categories?/archive', [['id', await expenseCategory(d)]]);
	},
	'/(app)/settings/categories?/restore': async (d) => {
		const id = await expenseCategory(d);
		await d.act('/settings/categories?/archive', [['id', id]]);
		await d.act('/settings/categories?/restore', [['id', id]]);
	},
	'/(app)/settings/recipe-categories?/add': async (d) => {
		await recipeCategory(d);
	},
	'/(app)/settings/recipe-categories?/rename': async (d) => {
		await d.act('/settings/recipe-categories?/rename', [
			['id', await recipeCategory(d)],
			['name', 'Tarts']
		]);
	},
	'/(app)/settings/recipe-categories?/move': async (d) => {
		await d.act('/settings/recipe-categories?/move', [
			['id', await recipeCategory(d)],
			['dir', 'up']
		]);
	},
	'/(app)/settings/recipe-categories?/archive': async (d) => {
		await d.act('/settings/recipe-categories?/archive', [['id', await recipeCategory(d)]]);
	},
	'/(app)/settings/recipe-categories?/restore': async (d) => {
		const id = await recipeCategory(d);
		await d.act('/settings/recipe-categories?/archive', [['id', id]]);
		await d.act('/settings/recipe-categories?/restore', [['id', id]]);
	},
	'/(app)/settings/discounts?/addDiscount': async (d) => {
		await discount(d);
	},
	'/(app)/settings/discounts?/editDiscount': async (d) => {
		await d.act('/settings/discounts?/editDiscount', [
			['id', await discount(d)],
			['label', 'Monday'],
			['amount', '15%']
		]);
	},
	'/(app)/settings/discounts?/archiveDiscount': async (d) => {
		await d.act('/settings/discounts?/archiveDiscount', [['id', await discount(d)]]);
	},
	'/(app)/settings/discounts?/restoreDiscount': async (d) => {
		const id = await discount(d);
		await d.act('/settings/discounts?/archiveDiscount', [['id', id]]);
		await d.act('/settings/discounts?/restoreDiscount', [['id', id]]);
	},
	'/(app)/settings/discounts?/moveDiscount': async (d) => {
		await d.act('/settings/discounts?/moveDiscount', [
			['id', await discount(d)],
			['dir', 'up']
		]);
	},
	'/(app)/settings/payment-types?/addPayment': async (d) => {
		await paymentType(d);
	},
	'/(app)/settings/payment-types?/renamePayment': async (d) => {
		await d.act('/settings/payment-types?/renamePayment', [
			['id', await paymentType(d)],
			['label', 'Tap to pay'],
			['isCash', 'on']
		]);
	},
	'/(app)/settings/payment-types?/archivePayment': async (d) => {
		await d.act('/settings/payment-types?/archivePayment', [['id', await paymentType(d)]]);
	},
	'/(app)/settings/payment-types?/restorePayment': async (d) => {
		const id = await paymentType(d);
		await d.act('/settings/payment-types?/archivePayment', [['id', id]]);
		await d.act('/settings/payment-types?/restorePayment', [['id', id]]);
	},
	'/(app)/settings/payment-types?/movePayment': async (d) => {
		await d.act('/settings/payment-types?/movePayment', [
			['id', await paymentType(d)],
			['dir', 'up']
		]);
	},

	'/make/[recipeId]?/move': async (d, b) => {
		await d.act(`/make/${b.dough}?/move`, [
			['lot', await dough(d, b)],
			['to', 'freezer']
		]);
	},
	'/make/[recipeId]?/count': async (d, b) => {
		await d.act(`/make/${b.dough}?/count`, [
			['lot', await dough(d, b)],
			['amount', '2.5']
		]);
	},
	'/make/[recipeId]?/toss': async (d, b) => {
		await d.act(`/make/${b.dough}?/toss`, [
			['lot', await dough(d, b)],
			['reason', 'Dry']
		]);
	},
	'/make/[recipeId]/session?/save': async (d, b) => {
		await makeDough(d, b);
		const lot = (await d.db
			.select()
			.from(lots)
			.where(and(eq(lots.itemId, b.doughItem), isNull(lots.voidedAt)))
			.get())!;
		// Cookies from scratch, dough and all, then from what's stored of it.
		const line = (await d.db
			.select()
			.from(recipeLines)
			.where(eq(recipeLines.itemId, b.doughItem))
			.get())!;
		for (const link of [{ kind: 'make' }, { kind: 'use', lots: [{ lotId: lot.id, qtyBase: 1 }] }])
			await d.act(`/make/${b.cookies}/session?/save&from=scratch&batches=1&order=${b.order}`, [
				['stop', await stage(d, b.cookies)],
				['count', '12'],
				['location', 'pantry'],
				['links', JSON.stringify({ [line.id]: link })]
			]);
	},

	'/sell/leftovers?/save': async (d, b) => {
		await stock(d, b);
		await d.act('/sell/leftovers?/save', [
			['saveId', crypto.randomUUID()],
			['eventId', ''],
			[`outcome-${b.cookieBox}`, 'tossed'],
			[`qty-${b.cookieBox}`, '4'],
			[`reason-${b.cookieBox}`, 'Stale']
		]);
	}
};

/** The selling screen's own work, and supplies taken when their day comes. */
export const OTHER_SCENARIOS: Record<string, Scenario> = {
	sale: async (d, b) => {
		await stock(d, b);
		await d.sell(saleOp(b, crypto.randomUUID(), Date.now()));
	},
	'sale undone': async (d, b) => {
		const id = crypto.randomUUID();
		await d.sell(saleOp(b, id, Date.now()));
		await d.sell({ kind: 'undo', id: crypto.randomUUID(), saleId: id, at: later() });
	},
	giveaway: async (d, b) => {
		await stock(d, b);
		const id = crypto.randomUUID();
		const lines = [{ productId: b.cookieBox, qty: 2 }];
		await d.sell({ kind: 'giveaway', id, occurredAt: Date.now(), eventId: null, lines });
		await d.sell({ kind: 'undoGiveaway', id: crypto.randomUUID(), giveawayId: id, at: later() });
	},
	'event and its till': async (d) => {
		const id = crypto.randomUUID();
		await d.sell({ kind: 'event', id, name: 'Pop-up', date: today(), createdAt: Date.now() });
		await d.sell({
			kind: 'till',
			id: crypto.randomUUID(),
			eventId: id,
			day: today(),
			field: 'start',
			cents: 5000,
			at: Date.now()
		});
	},
	'due supplies': async (d) => {
		const at = Date.now() + DAY;
		await d.takeDue(ymd(at), at);
	}
};
