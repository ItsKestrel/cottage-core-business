import { count, sql } from 'drizzle-orm';
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { beforeEach, describe, expect, it } from 'vitest';
import { runExclusive } from '../../src/lib/core/db/lock';
import { withTransaction } from '../../src/lib/core/db/transaction';
import type { CoreDb } from '../../src/lib/core/db/types';
import { settings } from '../../src/lib/core/db/schema';
import { openTestDb } from './helpers/db';

const t = sqliteTable('t', { id: integer('id').primaryKey(), v: text('v') });
const tick = () => new Promise((r) => setImmediate(r));

describe('withTransaction', () => {
	let db: CoreDb;
	const ids = async () => (await db.select().from(t).orderBy(t.id)).map((r) => r.id);
	const add = async (id: number) => {
		await db.insert(t).values({ id, v: 'x' });
	};

	beforeEach(async () => {
		db = await openTestDb();
		await db.run(sql`create table t (id integer primary key, v text)`);
	});

	it('commits', async () => {
		await withTransaction(db, async () => {
			await add(1);
		});
		expect(await ids()).toEqual([1]);
	});

	it('rolls back on throw and rethrows', async () => {
		await expect(
			withTransaction(db, async () => {
				await add(1);
				throw new Error('x');
			})
		).rejects.toThrow('x');
		expect(await ids()).toEqual([]);
	});

	it('nested withTransaction rolls back only the inner part', async () => {
		await withTransaction(db, async () => {
			await add(1);
			await withTransaction(db, async () => {
				await add(2);
				throw new Error('inner');
			}).catch(() => undefined);
		});
		expect(await ids()).toEqual([1]);
	});

	it('rethrows the callback error even if the transaction is already closed', async () => {
		await expect(
			withTransaction(db, async () => {
				await db.run(sql`ROLLBACK`);
				throw new Error('x');
			})
		).rejects.toThrow('x');
	});

	it('after a throw the next withTransaction commits normally', async () => {
		await withTransaction(db, async () => {
			throw new Error('x');
		}).catch(() => undefined);
		await withTransaction(db, async () => {
			await add(1);
		});
		const [row] = await db.select({ n: count() }).from(t);
		expect(row.n).toBe(1);
	});
});

describe('runExclusive', () => {
	it('runs calls one at a time', async () => {
		const log: string[] = [];
		const job = (n: number) => async () => {
			log.push(`start-${n}`);
			await tick();
			await tick();
			log.push(`end-${n}`);
		};
		await Promise.all([runExclusive(job(1)), runExclusive(job(2))]);
		expect(log).toEqual(['start-1', 'end-1', 'start-2', 'end-2']);
	});

	it('still runs the next call after a rejection', async () => {
		const first = await runExclusive(async () => {
			throw new Error('boom');
		});
		const second = await runExclusive(async () => 'ok');
		await expect(first).rejects.toThrow('boom');
		expect(await second).toBe('ok');
	});
});

describe('openTestDb', () => {
	it.runIf(process.env.CORE_DRIVER === 'proxy')(
		'proxy returns rows only when awaited',
		async () => {
			const db = await openTestDb();
			const pending = await db.select().from(settings).all();
			expect(pending).toBeInstanceOf(Promise);
			expect(Array.isArray(await pending)).toBe(true);
		}
	);

	it('opens a migrated database', async () => {
		const db = await openTestDb();
		expect(Array.isArray(await db.select().from(settings).all())).toBe(true);
	});
});
