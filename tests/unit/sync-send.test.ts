import { existsSync, mkdtempSync, readdirSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { runExclusive } from '../../src/lib/core/db/lock';
import {
	items,
	orderPayments,
	orders,
	recipes,
	syncIdMatches,
	syncReceipts,
	users
} from '../../src/lib/core/db/schema';
import { stockByProduct } from '../../src/lib/core/products/stock';
import { setRestoring } from '../../src/lib/server/backup/flags';
import { tick } from '../../src/lib/server/backup/schedule';
import { closeDb, getDb } from '../../src/lib/server/db';
import { serverFiles } from '../../src/lib/server/files';
import { connectDevice, syncIds } from '../../src/lib/server/sync/devices';
import { ourVersion } from '../../src/lib/server/sync/http';
import type { DeviceAction, Fields, SendAnswer } from '../../src/lib/sync/types';
import { DAY, jpg, seedBusiness, ymd, type Business } from './helpers/business';
import { actOn, testDevice, type TestDevice } from './helpers/sync-device';
import { saleOp } from './helpers/sync-scenarios';
import { syncRequest } from './helpers/sync-http';

let dir: string;
let b: Business;
let d: TestDevice;
let token: string;
let identity: string;
const HOUR = 3_600_000;
/** When another request could start. */
const soon = () => new Promise((r) => setImmediate(r));
beforeEach(async () => {
	dir = mkdtempSync(join(tmpdir(), 'send-'));
	vi.stubEnv('DATA_DIR', dir);
	b = await seedBusiness(getDb(), serverFiles());
	d = await testDevice(getDb(), serverFiles(), 'device-0001');
	token = await tokenFor('device-0001');
	({ identity } = await syncIds(getDb()));
});
afterEach(() => {
	closeDb();
	vi.unstubAllEnvs();
	rmSync(dir, { recursive: true, force: true });
});
const tokenFor = async (id: string) =>
	(await connectDevice(getDb(), { id, userId: 'quinn', label: 'Device', now: Date.now() }))!;

const body = (actions: unknown[], over: object = {}) => ({
	version: ourVersion(),
	identity,
	clock: Date.now(),
	held: { ids: [], records: [] },
	matches: [],
	actions,
	...over
});
const post = (actions: unknown[], over: object = {}, as = token) =>
	syncRequest('/sync/send', { token: as, body: body(actions, over) });
const send = async (actions: DeviceAction[], over: object = {}, as = token) => {
	const r = await post(actions, over, as);
	expect(r.status).toBe(200);
	return (await r.json()) as SendAnswer;
};
const upload = (action: string, field: string, bytes: Uint8Array, over: object = {}) =>
	syncRequest(`/sync/upload?action=${action}&field=${encodeURIComponent(field)}`, {
		method: 'POST',
		token,
		headers: { 'x-sync-version': JSON.stringify(ourVersion()), 'x-sync-identity': identity },
		body: bytes,
		...over
	});
const pay = (device: TestDevice, amount: string, at = Date.now()) =>
	device.act(
		`/orders/${b.order}?/pay`,
		[
			['kind', 'payment'],
			['amount', amount],
			['paymentTypeId', 'pay-cash']
		],
		{ at }
	);
const payments = () => getDb().select().from(orderPayments).all();
const newItem = (name: string): Fields => [
	['name', name],
	['kind', 'ingredient'],
	['dimension', 'mass'],
	['displayUnit', 'g']
];
const waiting = () =>
	existsSync(join(dir, 'sync-uploads')) ? readdirSync(join(dir, 'sync-uploads')) : [];

it('actions are performed in order, one at a time, and other requests get in between', async () => {
	for (const n of ['1', '2', '3']) await pay(d, n);
	const seen: number[] = [];
	const sending = send(d.queue);
	// Someone in the browser, asking again and again while the batch is performed.
	let done = false;
	const browsing = (async () => {
		while (!done) {
			await soon();
			seen.push(await runExclusive(async () => payments().length));
		}
	})();
	const { answers, stopped } = await sending;
	done = true;
	await browsing;
	expect(stopped).toBe(false);
	expect(answers.map((a) => [a.id, a.outcome])).toEqual(d.queue.map((a) => [a.id, 'applied']));
	expect(payments().map((p) => p.amountCents)).toEqual([100, 200, 300]);
	expect(seen).toEqual(expect.arrayContaining([1, 2]));
});

it('sending the same batch again gives the same answers', async () => {
	await pay(d, '1');
	const first = await send(d.queue);
	expect(await send(d.queue)).toEqual(first);
	expect(payments()).toHaveLength(1);
});

describe('files', () => {
	const photo = () => d.act(`/recipes/${b.cookies}?/photo`, [], { sent: { photo: jpg(7) } });

	it('a missing one stops the batch before its action', async () => {
		await pay(d, '1');
		const a = await photo();
		await pay(d, '2');
		const r = await send(d.queue);
		expect(r.answers.map((x) => x.outcome)).toEqual(['applied']);
		expect(r).toMatchObject({ stopped: true, missing: { action: a.id, field: 'photo' } });
		expect(getDb().select().from(syncReceipts).all()).toHaveLength(1);
		expect(payments()).toHaveLength(1);

		expect((await upload(a.id, 'photo', jpg(7))).status).toBe(200);
		expect((await send(d.queue)).answers).toHaveLength(3);
		expect(await serverFiles().read('photos', `recipe-${b.cookies}.jpg`)).toEqual(jpg(7));
	});

	it('go once their action is answered', async () => {
		const a = await photo();
		await upload(a.id, 'photo', jpg(7));
		expect(waiting()).toHaveLength(1);
		await send([a]);
		expect(waiting()).toEqual([]);
	});

	it('that no action came for go after a week', async () => {
		await upload(crypto.randomUUID(), 'photo', jpg(7));
		const [name] = waiting();
		const old = new Date(Date.now() - 8 * DAY);
		await tick();
		expect(waiting()).toHaveLength(1);
		utimesSync(join(dir, 'sync-uploads', name), old, old);
		await tick(Date.now() + 2 * DAY);
		expect(waiting()).toEqual([]);
	});

	it('are refused without a token, too large, or with a name that is a path', async () => {
		const id = crypto.randomUUID();
		expect((await upload(id, 'photo', jpg(1), { token: 'x'.repeat(43) })).status).toBe(401);
		expect((await upload(id, 'photo', new Uint8Array(10 * 1024 * 1024 + 1))).status).toBe(400);
		for (const [a, f] of [
			['../x', 'photo'],
			[id, '../photo'],
			[id, 'a/b'],
			[id, '']
		])
			expect((await upload(a, f, jpg(1))).status).toBe(400);
		expect(waiting()).toEqual([]);
	});
});

it('an account turned off while a batch is performed stops it', async () => {
	for (const n of ['1', '2', '3']) await pay(d, n);
	const sending = send(d.queue);
	const watch = async (): Promise<void> => {
		await soon();
		if (await runExclusive(async () => payments().length === 0)) return await watch();
		await runExclusive(async () => getDb().update(users).set({ disabledAt: 1 }).run());
	};
	await watch();
	const r = await sending;
	expect(r.stopped).toBe(true);
	expect(r.answers.length).toBe(payments().length);
	expect(payments().length).toBeLessThan(3);
	expect(await (await post(d.queue)).json()).toMatchObject({ code: 'disconnected' });
});

it('a restore that starts while a batch is performed stops it', async () => {
	for (const n of ['1', '2', '3']) await pay(d, n);
	const sending = send(d.queue);
	const watch = async (): Promise<void> => {
		await soon();
		if (await runExclusive(async () => payments().length === 0)) return await watch();
		await runExclusive(async () => setRestoring(true));
	};
	try {
		await watch();
		const r = await sending;
		expect(r.stopped).toBe(true);
		expect(r.answers.length).toBeLessThan(3);
	} finally {
		setRestoring(false);
	}
});

it("the device's clock is put right", async () => {
	const now = Date.now();
	await pay(d, '1', now + DAY - HOUR);
	await send(d.queue, { clock: now + DAY });
	expect(Math.abs(payments()[0].createdAt - (now - HOUR))).toBeLessThan(5000);
});

describe('the order things were done in is kept', () => {
	const now = () => Date.now();
	const boxes = async () => (await stockByProduct(getDb())).get(b.cookieBox)!.fresh;
	const count = (at: number) =>
		d.act(
			`/products/${b.cookieBox}?/counted`,
			[
				['fresh', '12'],
				['frozen', '0']
			],
			{ at }
		);
	const sell = (at: number) => d.sell(saleOp(b, crypto.randomUUID(), at), at);

	it('when a fast clock was put right in between', async () => {
		await count(now() + 2 * HOUR);
		await sell(now() - 60_000);
		await send(d.queue);
		expect(await boxes()).toBe(10);
	});

	it('across two sends, one of them slow to arrive', async () => {
		const at = now() - 60_000;
		await count(at);
		await sell(at + 10_000);
		await send(d.queue.slice(0, 1), { clock: now() - 20_000 });
		await send(d.queue.slice(1));
		expect(await boxes()).toBe(10);
	});

	it('and what waited for the person keeps its own time', async () => {
		const at = now() - 5 * HOUR;
		const early = await pay(d, '1', at);
		await pay(d, '2', at + 2 * HOUR);
		await send(d.queue.slice(1));
		await send([early]);
		const [, first] = payments();
		expect(Math.abs(first.createdAt - at)).toBeLessThan(5000);
	});

	it('is never dated in the future', async () => {
		for (const n of ['1', '2', '3']) await pay(d, n, now() + DAY);
		await send(d.queue);
		const times = payments().map((p) => p.createdAt);
		expect([...times].sort()).toEqual(times);
		expect(new Set(times).size).toBe(3);
		expect(Math.max(...times)).toBeLessThanOrEqual(now());
	});
});

describe('"same one"', () => {
	it('sends later actions to the record chosen', async () => {
		await actOn(getDb(), serverFiles(), '/inventory/new', newItem('Cocoa'));
		const cocoa = getDb().select().from(items).where(eq(items.nameKey, 'cocoa')).get()!;
		const made = await d.act('/inventory/new', newItem('Cocoa'));
		const from = Object.entries(made.made).find(([k]) => k.startsWith('item:'))![1][0];
		const opening = await d.act(`/inventory/${from}?/opening`, [
			['qty', '5'],
			['unit', 'g'],
			['cost', '1']
		]);
		const first = await send(d.queue);
		expect(first.answers).toMatchObject([
			{ reason: 'name-taken', match: { id: cocoa.id } },
			{ outcome: 'held' }
		]);
		const r = await send([opening], {
			held: { ids: [from], records: [] },
			matches: [{ from, to: cocoa.id }]
		});
		expect(r.answers).toMatchObject([{ outcome: 'applied' }]);
		expect(getDb().select().from(items).where(eq(items.id, cocoa.id)).get()!.onHandBase).toBe(5);
	});

	it("is refused for an id that isn't there", async () => {
		const from = crypto.randomUUID();
		const r = await post([], { matches: [{ from, to: crypto.randomUUID() }] });
		expect(r.status).toBe(400);
		expect(getDb().select().from(syncIdMatches).all()).toEqual([]);
	});
});

it('anything malformed is refused, and nothing is done', async () => {
	const a = JSON.parse(JSON.stringify(await pay(d, '1')));
	const bad: object[] = [
		{ ...a, id: 'x' },
		{ ...a, id: undefined },
		{ ...a, at: 'now' },
		{ ...a, version: null },
		{ ...a, made: { order: ['../x'] } },
		{ ...a, made: [] },
		{ ...a, url: 'https://example.com/' },
		{ ...a, fields: [['a']] },
		{ ...a, fields: { a: 1 } },
		{ ...a, files: [{ field: '../x', name: 'a', type: 'b' }] },
		{ ...a, before: { url: 1 } },
		{ ...a, basis: { spec: {}, rows: { recipes: [1] } } },
		{ ...a, kind: 'other' },
		{ ...a, kind: 'sell', op: { kind: 'sale' } },
		{ ...a, kind: 'due-supplies', today: 'x' }
	];
	for (const x of bad) expect((await post([a, x])).status, JSON.stringify(x)).toBe(400);
	for (const over of [
		{ clock: null },
		{ held: null },
		{ held: { ids: [1], records: [] } },
		{ matches: [{ from: 'x', to: 'y' }] },
		{ actions: {} },
		{ actions: Array(101).fill(a) }
	])
		expect((await post([a], over)).status, JSON.stringify(over).slice(0, 80)).toBe(400);
	expect(payments()).toEqual([]);
	expect(getDb().select().from(syncReceipts).all()).toEqual([]);
});

it('an address that cannot be read is turned down, not a crash', async () => {
	const a = await pay(d, '1');
	const { answers } = await send([
		{ ...a, id: crypto.randomUUID(), url: '/%zz?/pay' },
		{ ...a, id: crypto.randomUUID(), url: '//x/y' },
		a
	]);
	expect(answers.map((x) => x.outcome)).toEqual(['turned-down', 'turned-down', 'applied']);
});

it('work saved by a newer version waits for the server to be updated', async () => {
	const a = await pay(d, '1');
	const r = await post([{ ...a, version: 99 }]);
	expect(await r.json()).toMatchObject({ code: 'version', older: 'server' });
	expect(r.status).toBe(409);
});

it('two devices sending at once each keep their own ids', async () => {
	const other = await testDevice(getDb(), serverFiles(), 'device-0002');
	const otherToken = await tokenFor('device-0002');
	const order = (name: string): Fields => [
		['customerName', name],
		['dueDate', ymd(Date.now() + DAY)],
		['fulfilment', 'pickup'],
		['line.id', ''],
		['line.kind', 'custom'],
		['line.productId', ''],
		['line.description', 'Cake'],
		['line.qty', '1'],
		['line.price', '20'],
		['line.recipeId', ''],
		['line.roughCost', ''],
		['line.taxable', '1']
	];
	const made: [string, string][] = [];
	for (let i = 0; i < 5; i++)
		for (const device of [d, other]) {
			const a = await device.act('/orders/new', order(`${device.id} ${i}`));
			made.push([a.made.order[0], `${device.id} ${i}`]);
		}
	const [one, two] = await Promise.all([send(d.queue), send(other.queue, {}, otherToken)]);
	expect([...one.answers, ...two.answers].map((a) => a.outcome)).toEqual(Array(10).fill('applied'));
	for (const [id, name] of made)
		expect(getDb().select().from(orders).where(eq(orders.id, id)).get()!.customerName).toBe(name);
	expect(getDb().select().from(recipes).all()).toHaveLength(2);
});
