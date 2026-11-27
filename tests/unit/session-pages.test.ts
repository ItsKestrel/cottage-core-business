import { eq } from 'drizzle-orm';
import { openDb, type AppDb } from '../../src/lib/server/db';
import { makeSessions } from '../../src/lib/server/db/schema';
import { createOwner } from '../../src/lib/server/users';
import { saveRecipe } from '../../src/lib/server/recipes/recipes';
import { insertSession, recipeDraft } from './recipe-fixtures';

let db: AppDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { load as listLoad } from '../../src/routes/(app)/sessions/+page.server';
import { actions, load } from '../../src/routes/(app)/sessions/[id]/+page.server';

type Fn = (e: unknown) => Promise<any>;
let ownerId: string;
let parent: string;
let child: string;

beforeEach(async () => {
	db = openDb(':memory:');
	ownerId = (
		await createOwner(db, {
			username: 'quinn',
			displayName: 'Quinn',
			password: 'password123',
			pin: '1234',
			businessName: 'Quinn Bakes',
			currency: 'USD',
			timezone: 'UTC'
		})
	).id;
	const recipeId = saveRecipe(db, recipeDraft());
	parent = insertSession(db, recipeId);
	child = insertSession(db, recipeId);
	db.update(makeSessions).set({ parentSessionId: parent }).where(eq(makeSessions.id, child)).run();
});

const post = (id: string, values: Record<string, string>) => {
	const fd = new FormData();
	for (const [k, v] of Object.entries(values)) fd.set(k, v);
	return (actions.void as unknown as Fn)({
		request: new Request('http://localhost/x', { method: 'POST', body: fd }),
		params: { id },
		locals: { user: { id: ownerId } }
	});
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
		const d = await (load as unknown as Fn)({ params: { id: parent } });
		expect(d.session.voided).toBe(true);
	});

	it('lists top-level sessions with children, and 404s an unknown one', async () => {
		const d = await (listLoad as unknown as Fn)({});
		expect(d.entries).toHaveLength(1);
		expect(d.entries[0].children).toHaveLength(1);
		expect(() => (load as unknown as Fn)({ params: { id: 'nope' } })).toThrow(
			expect.objectContaining({
				status: 404
			})
		);
	});
});
