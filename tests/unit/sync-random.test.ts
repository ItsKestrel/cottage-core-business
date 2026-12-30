// A device and people in the browser do things in any order, with the connection dropping
// anywhere. However it goes, both sides end up the same and nothing is lost or done twice.
import { isNull } from 'drizzle-orm';
import { resolveAction } from '../../src/lib/backend/dispatch';
import { runAction } from '../../src/lib/backend/run';
import { newScope, runInScope } from '../../src/lib/core/action-scope';
import type { CoreDb } from '../../src/lib/core/db/types';
import { withTransaction } from '../../src/lib/core/db/transaction';
import {
	lots,
	orderPayments,
	sales,
	syncDevices,
	syncReceipts
} from '../../src/lib/core/db/schema';
import { takeDueSupplies } from '../../src/lib/core/events/supplies';
import type { Files } from '../../src/lib/core/files';
import { recomputeAll } from '../../src/lib/core/inventory/ledger';
import { recomputeLot } from '../../src/lib/core/kitchen/lots';
import { applyOp } from '../../src/lib/core/selling/sync';
import { keepHistory } from '../../src/lib/sync/history';
import { changedRows, lastChange, putRows } from '../../src/lib/sync/receive';
import { setRecording } from '../../src/lib/sync/tables';
import type { Answer, DeviceAction, Fields, Received } from '../../src/lib/sync/types';
import type { SyncOp } from '../../src/lib/sync-ops';
import { seedBusiness, type Business } from './helpers/business';
import { clientOf, copyTestDb, openTestDb } from './helpers/db';
import { QUINN, testEvent } from './helpers/event';
import { memoryFiles } from './helpers/memory-files';
import { performOn, testDevice, type Sent, type TestDevice } from './helpers/sync-device';
import { OTHER_SCENARIOS, SCENARIOS } from './helpers/sync-scenarios';
import { synced } from './helpers/synced';

const START = Date.UTC(2026, 10, 2, 9);
const STEPS = 60;
const seeds = process.env.SYNC_SEED
	? [Number(process.env.SYNC_SEED)]
	: Array.from({ length: Number(process.env.SYNC_SEEDS ?? 20) }, (_, i) => i + 1);

/** The same numbers for the same seed. */
function randomOf(seed: number) {
	let a = seed * 0x9e3779b9;
	return () => {
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
	};
}

/** Sam, in the browser: does what a device does, but on the server itself. */
function browser(db: CoreDb, files: Files) {
	const queue: { made: Record<string, string[]> }[] = [];
	const doIt = async (fn: () => Promise<void>, at = Date.now()) => {
		const scope = newScope({ now: at });
		await runInScope(scope, fn);
		queue.push({ made: scope.made });
	};
	return {
		id: 'browser',
		db,
		files,
		queue,
		held: { ids: [], records: [] },
		uploads: new Map(),
		act: (url: string, fields: Fields = [], o: { at?: number; sent?: Sent } = {}) =>
			doIt(async () => {
				const target = resolveAction(new URL(url, 'http://localhost'))!;
				const formData = new FormData();
				for (const [k, v] of fields) formData.append(k, v);
				for (const [k, v] of Object.entries(o.sent ?? {}))
					formData.append(k, new File([v as BlobPart], 'photo.jpg', { type: 'image/jpeg' }));
				const e = testEvent({
					db,
					files,
					url,
					params: target.params,
					routeId: target.routeId,
					user: { ...QUINN, id: 'sam' },
					formData
				});
				const r = await keepHistory(e, target.name, () =>
					runAction({ [target.name]: target.action }, target.name, e)
				);
				if (r.type === 'failure' || r.type === 'error') throw new Refused(JSON.stringify(r));
			}, o.at),
		sell: (op: SyncOp, at = Date.now()) =>
			doIt(async () => {
				await withTransaction(db, (t) => applyOp(t, op, { userId: 'sam', now: at }));
			}, at),
		takeDue: (today: string, at = Date.now()) =>
			doIt(async () => {
				await takeDueSupplies(db, today, at);
			}, at)
	};
}
class Refused extends Error {}

/**
 * Every row, for comparing stock. Adding the same amounts in another order can differ in the last
 * digit, and an average cost waits for the next stock change when a recipe's yield changes.
 */
const stockOf = (db: CoreDb) =>
	JSON.parse(JSON.stringify(synced(db)), (k, v) => {
		if (k === 'avg_cost_cents_per_base') return undefined;
		return typeof v === 'number' && !Number.isInteger(v) ? Math.round(v * 1e6) / 1e6 : v;
	});

/** Every sale and payment. */
const moneyIn = async (db: CoreDb) =>
	[
		...(await db.select({ id: sales.id }).from(sales).all()),
		...(await db.select({ id: orderPayments.id }).from(orderPayments).all())
	].map((r) => r.id);

const wire = <T>(v: T): T => JSON.parse(JSON.stringify(v));

for (const seed of seeds)
	it(`seed ${seed}`, { timeout: 60_000 }, async () => {
		const random = randomOf(seed);
		const pick = <T>(all: readonly T[]) => all[Math.floor(random() * all.length)];
		vi.useFakeTimers({ toFake: ['Date'], now: START });
		vi.spyOn(crypto, 'randomUUID').mockImplementation(() => {
			const hex = Array.from({ length: 32 }, () => Math.floor(random() * 16).toString(16)).join('');
			return hex.replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-') as ReturnType<
				typeof crypto.randomUUID
			>;
		});
		try {
			const db = await openTestDb();
			const files = memoryFiles();
			const b = await seedBusiness(db, files);
			await db
				.insert(syncDevices)
				.values({ id: 'phone-1', userId: 'quinn', label: 'D', tokenHash: 'x', createdAt: 1 })
				.run();
			await setRecording(db, true);
			const atStart = await moneyIn(db);
			const d = await testDevice(db, files);
			const sam = browser(db, files);
			let since = await lastChange(db);
			let mine = await lastChange(d.db);
			const answers = new Map<string, Answer>();
			const sent = new Map<string, DeviceAction>();
			const log: string[] = [];

			const settle = (a: Answer) => {
				const before = answers.get(a.id);
				if (before && before.outcome !== 'held') expect(a).toEqual(before);
				answers.set(a.id, a);
			};
			/** A whole sync, or one that ends where `cut` says. */
			const sync = async (cut?: 'before' | 'mid-send' | 'unanswered' | 'before-putting') => {
				if (cut === 'before') return;
				const batch = [...d.queue];
				const reach = cut === 'mid-send' ? Math.floor(random() * batch.length) : batch.length;
				for (const a of batch.slice(0, reach)) {
					sent.set(a.id, a);
					const answer = wire(await performOn(db, files, d, a));
					// The server did it, but the answer never came.
					if (cut === 'unanswered' && a === batch.at(-1)) return;
					settle(answer);
					d.queue.splice(d.queue.indexOf(a), 1);
				}
				if (cut === 'mid-send') return;
				const own = await changedRows(d.db, mine, []);
				const r = wire(
					await changedRows(
						db,
						since,
						own!.rows.map(({ table, key }) => ({ table, key }))
					)
				) as Received;
				if (cut === 'before-putting') return;
				await putRows(d.db, r);
				for (const { row } of r.rows)
					for (const [area, name] of [
						['photos', row?.photo],
						['receipts', row?.receiptFile]
					] as const)
						if (name)
							await d.files.write(area, String(name), (await files.read(area, String(name)))!);
				since = r.upTo;
				mine = await lastChange(d.db);
			};

			const all = Object.entries({ ...SCENARIOS, ...OTHER_SCENARIOS });
			let worked = 0;
			for (let i = 0; i < STEPS; i++) {
				vi.setSystemTime(Date.now() + Math.floor(random() * 5 * 3_600_000));
				const roll = random();
				if (roll < 0.7) {
					const [name, scenario] = pick(all);
					const who = roll < 0.4 ? d : (sam as unknown as TestDevice);
					try {
						await scenario(who, b as Business);
						worked++;
						log.push(`${who.id}: ${name}`);
					} catch (e) {
						// They're told why, as anyone is; what they did before that stays done.
						log.push(`${who.id}: ${name} refused: ${String(e).slice(0, 100)}`);
					}
				} else {
					const cut =
						roll < 0.85
							? undefined
							: pick(['before', 'mid-send', 'unanswered', 'before-putting'] as const);
					log.push(`sync ${cut ?? ''}`);
					await sync(cut);
				}
			}
			await sync();
			if (process.env.SYNC_SEED) console.log(log.join('\n'), [...answers.values()]);

			expect(worked).toBeGreaterThan(15);
			expect(d.queue).toEqual([]);
			expect(synced(d.db)).toEqual(synced(db));

			// Every stored total is what its rows add up to.
			const again = await copyTestDb(db);
			await recomputeAll(again);
			for (const l of await again.select().from(lots).where(isNull(lots.voidedAt)).all())
				await recomputeLot(again, l.id);
			expect(stockOf(again)).toEqual(stockOf(db));

			// Everything sent was answered, once, and what was turned down says why.
			expect([...answers.keys()].sort()).toEqual([...sent.keys()].sort());
			for (const a of answers.values()) {
				if (a.outcome === 'turned-down') {
					expect(a.reason, a.messages.join()).not.toBe('unexpected');
					expect(a.messages.length).toBeGreaterThan(0);
				}
			}
			const receipts = await db.select().from(syncReceipts).all();
			expect(receipts.length).toBe(
				[...answers.values()].filter((a) => a.outcome !== 'held').length
			);

			// Money: each accepted sale and payment is there once, and there is no other.
			const accepted = [...sent.values()].filter((a) => answers.get(a.id)!.outcome === 'applied');
			const ids = new Set([...accepted, ...sam.queue].flatMap((a) => Object.values(a.made).flat()));
			for (const a of accepted) if (a.kind === 'sell' && a.op.kind === 'sale') ids.add(a.op.id);
			const taken = (await moneyIn(db)).filter((id) => !atStart.includes(id));
			const samsSales = clientOf(db)
				.prepare("select id from sales where created_by = 'sam'")
				.pluck()
				.all() as string[];
			for (const id of taken) expect(ids.has(id) || samsSales.includes(id), id).toBe(true);
			for (const a of accepted)
				if (a.kind === 'sell' && a.op.kind === 'sale') expect(taken).toContain(a.op.id);
		} catch (e) {
			(e as Error).message += `\n(run it alone with SYNC_SEED=${seed})`;
			throw e;
		} finally {
			vi.useRealTimers();
			vi.restoreAllMocks();
		}
	});
