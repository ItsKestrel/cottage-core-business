import { AREAS } from '../../../src/lib/areas';
import type { CoreDb } from '../../../src/lib/core/db/types';
import { users } from '../../../src/lib/core/db/schema';
import type { Files } from '../../../src/lib/core/files';
import { createEvent } from '../../../src/lib/core/events/events';
import { setMenuQty } from '../../../src/lib/core/events/menu';
import { addSupply } from '../../../src/lib/core/events/supplies';
import { createItem } from '../../../src/lib/core/inventory/items';
import { createVariant } from '../../../src/lib/core/inventory/variants';
import { recordOpening } from '../../../src/lib/core/inventory/ledger';
import {
	createOrder,
	getOrder,
	setOrderBatches,
	setStatusByHand
} from '../../../src/lib/core/orders/orders';
import { savePhoto } from '../../../src/lib/core/photos';
import { saveProductForm } from '../../../src/lib/core/products/form';
import { setProductPhoto } from '../../../src/lib/core/products/products';
import {
	getRecipe,
	saveRecipe,
	setRecipePhoto,
	VARIANT_ID
} from '../../../src/lib/core/recipes/recipes';
import { recordSale } from '../../../src/lib/core/selling/sales';
import { saveSavedDiscount } from '../../../src/lib/core/selling/setup';
import { updateSettings } from '../../../src/lib/core/settings';
import { todayYmd } from '../../../src/lib/dates';
import { ingDraft, recipeDraft, stageDraft } from '../recipe-fixtures';

export const DAY = 86_400_000;
export const jpg = (n: number) => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, n]);
export const ymd = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Quinn owns the business and Sam helps. */
export async function addPeople(db: CoreDb) {
	for (const [id, displayName] of [
		['quinn', 'Quinn'],
		['sam', 'Sam']
	])
		await db
			.insert(users)
			.values({
				id,
				username: id,
				displayName,
				passwordHash: 'x',
				areas: JSON.stringify(AREAS),
				createdAt: id === 'quinn' ? 1 : 2
			})
			.run();
}

/**
 * A small business with one of everything that can be edited: 10 kg of flour; Dough, stored in
 * batches of 500 g flour; Cookies, a dozen from 1 batch of dough; a cookie box of 6; an order for
 * two boxes and a cake; tomorrow's market with boxes on the menu and napkins to bring.
 */
export async function seedBusiness(db: CoreDb, files: Files, now = Date.now()) {
	await updateSettings(db, {
		businessName: 'Test Bakery',
		currency: 'USD',
		timezone: 'UTC',
		taxMode: 'added',
		taxRateBps: 700
	});
	await addPeople(db);
	const stock = async (
		name: string,
		kind: 'ingredient' | 'packaging' | 'supply',
		dimension: 'mass' | 'count',
		qty: number
	) => {
		const { id } = await createItem(db, {
			name,
			kind,
			dimension,
			displayUnit: dimension === 'mass' ? 'g' : 'each'
		});
		await recordOpening(db, {
			itemId: id,
			qtyBase: qty,
			unitCostCents: 1,
			occurredAt: now - 10 * DAY,
			userId: 'quinn'
		});
		return id;
	};
	const flour = await stock('Flour', 'ingredient', 'mass', 10_000);
	const egg = await stock('Egg', 'ingredient', 'count', 60);
	const box = await stock('Box', 'packaging', 'count', 100);
	const napkin = await stock('Napkin', 'supply', 'count', 500);
	const yolk = (
		await createVariant(db, egg, { name: 'Egg yolk', unit: 'each', countLabel: 'yolk', gives: 1 })
	).id;

	const dough = await saveRecipe(
		db,
		recipeDraft({
			name: 'Dough',
			newCategory: 'Basics',
			stages: [stageDraft({ name: 'Mix', unit: 'batch' })],
			lines: [ingDraft(flour, { amount: '500' })],
			steps: [{ key: 'a', stage: 's1', text: 'Mix it' }]
		})
	);
	const doughRecipe = (await getRecipe(db, dough))!;
	const doughItem = doughRecipe.stages[0].outputItem!.id;
	const cookies = await saveRecipe(
		db,
		recipeDraft({
			name: 'Cookies',
			lines: [
				ingDraft(doughItem, { amount: '1', unit: 'batch' }),
				ingDraft(`${VARIANT_ID}${yolk}`, { amount: '2', unit: 'each' })
			]
		})
	);
	const cookieItem = (await getRecipe(db, cookies))!.stages[0].outputItem!.id;
	await setRecipePhoto(db, cookies, await savePhoto(files, 'recipe', cookies, jpg(1)));

	const cookieBox = await saveProductForm(
		db,
		{
			name: 'Cookie box',
			price: '6.00',
			taxable: true,
			forSale: true,
			sortOrder: '',
			color: '',
			lines: [
				{ key: 'a', kind: 'content', itemId: cookieItem, amount: '6', unit: 'each', newName: '' },
				{ key: 'b', kind: 'packaging', itemId: box, amount: '1', unit: 'each', newName: '' }
			]
		},
		null
	);
	await setProductPhoto(db, cookieBox, await savePhoto(files, 'product', cookieBox, jpg(2)));

	const order = (
		await createOrder(
			db,
			{
				customer: { name: 'Robin', phone: '555 0100' },
				dueDate: ymd(now + 5 * DAY),
				fulfilment: 'pickup',
				discount: { kind: 'amount', cents: 100 },
				taxRateOverrideBps: null,
				lines: [
					{ kind: 'product', productId: cookieBox, qty: 2, discount: null },
					{
						kind: 'custom',
						description: 'Birthday cake',
						qty: 1,
						priceCents: 4000,
						recipeId: cookies,
						taxable: true,
						discount: null
					}
				]
			},
			'quinn',
			now - DAY
		)
	).id;
	await setStatusByHand(db, order, 'confirmed');
	await setOrderBatches(db, order, cookies, 3);
	const line = (await getOrder(db, order, ymd(now)))!.lines[0].id;

	const market = (await createEvent(db, { name: 'Market', date: ymd(now + DAY) })).id;
	await setMenuQty(db, market, cookieBox, 10);
	await addSupply(
		db,
		market,
		{ itemId: napkin, containers: 2, qtyEach: 50, unit: 'each' },
		{ today: todayYmd('UTC'), userId: 'quinn', now }
	);
	const sale = crypto.randomUUID();
	await recordSale(db, {
		id: sale,
		occurredAt: now - 3_600_000,
		eventId: null,
		paymentTypeId: 'pay-cash',
		cashReceivedCents: null,
		saleDiscount: null,
		tax: { mode: 'added', rateBps: 700 },
		lines: [
			{
				kind: 'product',
				productId: cookieBox,
				qty: 1,
				listPriceCents: 600,
				taxable: true,
				discount: null
			}
		],
		userId: 'quinn'
	});
	const discount = (await saveSavedDiscount(db, { label: 'Friends', kind: 'percent', value: 1000 }))
		.id;
	return {
		flour,
		egg,
		box,
		napkin,
		yolk,
		dough,
		doughItem,
		cookies,
		cookieItem,
		cookieBox,
		order,
		line,
		market,
		sale,
		discount
	};
}
export type Business = Awaited<ReturnType<typeof seedBusiness>>;
