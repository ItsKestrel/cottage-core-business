import { eq } from 'drizzle-orm';
import { makeSessions } from '../../src/lib/core/db/schema';
import { createOwner } from '../../src/lib/server/users';
import { getRecipe, saveRecipe } from '../../src/lib/core/recipes/recipes';
import { saveSession } from '../../src/lib/core/kitchen/make';
import { insertSession, recipeDraft } from './recipe-fixtures';
import { T0, variantKit, variantLine } from './variant-fixtures';

let db: AppDb;
import { load as listLoad } from '../../src/routes/(app)/sessions/page.backend';
import { actions, load } from '../../src/routes/(app)/sessions/[id]/page.backend';
import { openDb, type AppDb } from '../../src/lib/server/db';
import { QUINN, testEvent } from './helpers/event';

type Fn = (e: unknown) => Promise<any>;
let ownerId: string;
let parent: string;
let child: string;

beforeEach(async () => {
	db = openDb(':memory:');
	ownerId = (
		await createOwner(db, {
			username: 'sam',
			displayName: 'Sam',
			password: 'password123',
			pin: '1234',
			businessName: 'Sam Bakes',
			currency: 'USD',
			timezone: 'UTC'
		})
	).id;
	const recipeId = await saveRecipe(db, recipeDraft());
	parent = await insertSession(db, recipeId);
	child = await insertSession(db, recipeId);
	await db
		.update(makeSessions)
		.set({ parentSessionId: parent })
		.where(eq(makeSessions.id, child))
		.run();
});

const post = (id: string, values: Record<string, string>) => {
	const fd = new FormData();
	for (const [k, v] of Object.entries(values)) fd.set(k, v);
	return (actions.void as unknown as Fn)(
		testEvent({
			db,
			url: `/sessions/${id}?/void`,
			params: { id },
			user: { ...QUINN, id: ownerId },
			formData: fd
		})
	);
};

describe('sessions pages', () => {
	it('void action shows the parent-first message', async () => {
		const r = await post(child, { reason: 'Mistake' });
		expect(r.status).toBe(400);
		expect(r.data.fields.session).toBe('Void the session it was made in');
	});

	it('void action needs a reason, then voids the group', async () => {
		const none = await post(parent, { reason: ' ' });
		expect(none.data.fields.reason).toBe('Give a reason for voiding');
		const ok = await post(parent, { reason: 'Mistake' });
		expect(ok.ok).toBe(true);
		const d = await (load as unknown as Fn)(
			testEvent({ db, url: `/sessions/${parent}`, params: { id: parent } })
		);
		expect(d.session.voided).toBe(true);
	});

	it('lists top-level sessions with children, and 404s an unknown one', async () => {
		const d = await (listLoad as unknown as Fn)(testEvent({ db, url: '/sessions' }));
		expect(d.entries).toHaveLength(1);
		expect(d.entries[0].children).toHaveLength(1);
		await expect(
			(load as unknown as Fn)(testEvent({ db, url: `/sessions/${'nope'}`, params: { id: 'nope' } }))
		).rejects.toThrow(
			expect.objectContaining({
				status: 404
			})
		);
	});
});

describe('a session with variant lines', () => {
	it('shows what each variant line took of its parent', async () => {
		const k = await variantKit({ db: openDb(':memory:') });
		db = k.db as AppDb;
		const recipeId = await saveRecipe(
			db,
			recipeDraft({
				name: 'Pavlova',
				lines: [
					variantLine(k.white, '6', 'each'),
					variantLine(k.yolk, '3', 'each'),
					variantLine(k.zest, '2', 'tsp')
				]
			})
		);
		const { sessionId } = await saveSession(db, {
			recipeId,
			stopStageId: (await getRecipe(db, recipeId))!.stages[0].id,
			from: { kind: 'scratch', batches: 1 },
			count: 12,
			location: 'fridge',
			links: {},
			occurredAt: T0 + 3_600_000,
			userId: null
		});
		const lines = (
			await (load as unknown as Fn)(
				testEvent({ db, url: `/sessions/${sessionId}`, params: { id: sessionId } })
			)
		).session.lines;
		expect(lines.filter((l: { kind: string }) => l.kind === 'ingredient')).toMatchObject([
			{ text: '6 each Egg white', took: 'took 6 Egg' },
			{ text: '3 each Egg yolk', took: 'shared with the other Egg lines' },
			{ text: '2 tsp Lemon zest', took: 'took 1 Lemon' }
		]);
	});
});
