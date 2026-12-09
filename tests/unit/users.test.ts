import { eq } from 'drizzle-orm';
import { AREAS, type Area } from '../../src/lib/areas';
import { sessions, users } from '../../src/lib/core/db/schema';
import { ValidationError } from '../../src/lib/core/errors';
import { getSettings } from '../../src/lib/core/settings';
import { createSession, enterSelling } from '../../src/lib/server/auth/session';
import {
	authenticate,
	createOwner,
	createUser,
	disableUser,
	setAreas,
	setPin
} from '../../src/lib/server/users';
import {
	creatorName,
	creatorNames,
	getUser,
	isValidPin,
	listUsers
} from '../../src/lib/core/users';
import { openDb, type AppDb } from '../../src/lib/server/db';

const owner = {
	username: '  Quinn ',
	displayName: 'Quinn',
	password: 'password123',
	pin: '1234',
	businessName: 'Quinn Bakes',
	currency: 'USD',
	timezone: 'America/Chicago'
};

it('createOwner normalizes username and writes settings', async () => {
	const d = openDb(':memory:');
	const u = await createOwner(d, owner);
	expect(u.username).toBe('quinn');
	expect(u.areas).toEqual([...AREAS]);
	expect(u.hasPin).toBe(true);
	expect(u).not.toHaveProperty('passwordHash');
	expect(await getSettings(d)).toMatchObject({ businessName: 'Quinn Bakes', currency: 'USD' });
});

it('second createOwner rejects', async () => {
	const d = openDb(':memory:');
	await createOwner(d, owner);
	await expect(createOwner(d, owner)).rejects.toMatchObject({
		fields: { setup: expect.any(String) }
	});
});

it('failed owner creation leaves no settings row', async () => {
	const d = openDb(':memory:');
	await expect(createOwner(d, { ...owner, pin: 'abc' })).rejects.toBeInstanceOf(ValidationError);
	await expect(createOwner(d, { ...owner, currency: 'ZZ' })).rejects.toBeInstanceOf(
		ValidationError
	);
	expect(await getSettings(d)).toBeNull();
	expect(await listUsers(d)).toEqual([]);
});

it('authenticate', async () => {
	const d = openDb(':memory:');
	const u = await createOwner(d, owner);
	expect(await authenticate(d, 'QUINN', 'password123')).toEqual(u);
	expect(await authenticate(d, 'quinn', 'wrong')).toBeNull();
	expect(await authenticate(d, 'nobody', 'password123')).toBeNull();
});

it('createUser rejects duplicate username', async () => {
	const d = openDb(':memory:');
	await createOwner(d, owner);
	await expect(
		createUser(d, {
			username: 'Quinn',
			displayName: 'X',
			password: 'password123',
			areas: ['selling']
		})
	).rejects.toMatchObject({ fields: { username: expect.any(String) } });
});

it('isValidPin', () => {
	expect(isValidPin('1234')).toBe(true);
	expect(isValidPin('123456')).toBe(true);
	for (const p of ['123', '1234567', '12a4']) expect(isValidPin(p)).toBe(false);
});

it('setPin validates', async () => {
	const d = openDb(':memory:');
	const u = await createOwner(d, owner);
	await expect(setPin(d, u.id, '12')).rejects.toBeInstanceOf(ValidationError);
});

it('createUser needs at least one area', async () => {
	const d = openDb(':memory:');
	await createOwner(d, owner);
	await expect(
		createUser(d, { username: 'sam', displayName: 'Sam', password: 'password123', areas: [] })
	).rejects.toMatchObject({ fields: { areas: 'Tick at least one area.' } });
});

it('createUser keeps known areas, in order, once', async () => {
	const d = openDb(':memory:');
	await createOwner(d, owner);
	const u = await createUser(d, {
		username: 'sam',
		displayName: 'Sam',
		password: 'password123',
		areas: ['money', 'kitchen', 'money']
	});
	expect(u.areas).toEqual(['kitchen', 'money']);
	expect((await getUser(d, u.id))?.areas).toEqual(['kitchen', 'money']);
});

it('cannot disable the last Admin', async () => {
	const d = openDb(':memory:');
	const u = await createOwner(d, owner);
	await createUser(d, {
		username: 'sam',
		displayName: 'Sam',
		password: 'password123',
		areas: ['selling', 'orders', 'kitchen', 'inventory', 'money']
	});
	expect(() => disableUser(d, u.id)).toThrow(ValidationError);
	try {
		disableUser(d, u.id);
	} catch (e) {
		expect((e as ValidationError).fields.user).toBe('Cannot disable the last Admin');
	}
});

it('can disable one of two Admins', async () => {
	const d = openDb(':memory:');
	const u = await createOwner(d, owner);
	await createUser(d, {
		username: 'sam',
		displayName: 'Sam',
		password: 'password123',
		areas: ['admin']
	});
	disableUser(d, u.id);
	expect((await getUser(d, u.id))?.disabled).toBe(true);
});

it('disabling a helper blocks login and deletes sessions', async () => {
	const d = openDb(':memory:');
	await createOwner(d, owner);
	const h = await createUser(d, {
		username: 'helper',
		displayName: 'Helper',
		password: 'password123',
		areas: ['selling']
	});
	expect(h.hasPin).toBe(false);
	await d
		.insert(sessions)
		.values({
			id: 's1',
			userId: h.id,
			deviceLabel: 'd',
			userAgent: 'ua',
			createdAt: 1,
			lastSeenAt: 1,
			expiresAt: 2
		})
		.run();
	disableUser(d, h.id);
	expect(await authenticate(d, 'helper', 'password123')).toBeNull();
	expect(await d.select().from(sessions).all()).toEqual([]);
	expect((await getUser(d, h.id))?.disabled).toBe(true);
	expect(await listUsers(d)).toHaveLength(2);
});

it('createOwner reports user and settings errors together', async () => {
	const d = openDb(':memory:');
	await expect(createOwner(d, { ...owner, pin: '12', currency: 'XX' })).rejects.toMatchObject({
		fields: { pin: expect.any(String), currency: expect.any(String) }
	});
});

it('a user whose areas are not readable loads with none', async () => {
	const d = openDb(':memory:');
	const u = await createOwner(d, owner);
	await d.update(users).set({ areas: 'not json' }).run();
	expect((await getUser(d, u.id))?.areas).toEqual([]);
});

describe('setAreas', () => {
	const mk = (d: AppDb, username: string, areas: Area[]) =>
		createUser(d, { username, displayName: username, password: 'password123', areas });
	const msg = async (fn: () => unknown) => {
		try {
			await fn();
		} catch (e) {
			return (e as ValidationError).fields;
		}
		return null;
	};

	it('sets the areas and getUser agrees', async () => {
		const d = openDb(':memory:');
		const u = await mk(d, 'sam', ['selling']);
		const out = setAreas(d, u.id, ['selling', 'kitchen']);
		expect(out.areas).toEqual(['selling', 'kitchen']);
		expect((await getUser(d, u.id))?.areas).toEqual(['selling', 'kitchen']);
	});

	it("taking Selling away ends that user's Selling mode, and only theirs", async () => {
		const d = openDb(':memory:');
		const u = await mk(d, 'sam', ['selling', 'orders']);
		const v = await mk(d, 'val', ['selling', 'orders']);
		const a = createSession(d, u.id, { userAgent: '', now: Date.now() }).session;
		const b = createSession(d, v.id, { userAgent: '', now: Date.now() }).session;
		enterSelling(d, a.id, Date.now());
		enterSelling(d, b.id, Date.now());
		const sellingAt = async (id: string) =>
			(await d.select().from(sessions).where(eq(sessions.id, id)).get())!.sellingAt;
		setAreas(d, u.id, ['selling', 'orders', 'kitchen']);
		expect(await sellingAt(a.id)).not.toBeNull();
		setAreas(d, u.id, ['orders']);
		expect(await sellingAt(a.id)).toBeNull();
		expect(await sellingAt(b.id)).not.toBeNull();
	});

	it('needs at least one area', async () => {
		const d = openDb(':memory:');
		const u = await mk(d, 'sam', ['selling']);
		expect(await msg(() => setAreas(d, u.id, []))).toEqual({ areas: 'Tick at least one area.' });
	});

	it('an unknown user is not found', async () => {
		const d = openDb(':memory:');
		expect(await msg(() => setAreas(d, 'nope', ['selling']))).toEqual({ user: 'User not found' });
	});

	it('the only active Admin cannot lose Admin', async () => {
		const d = openDb(':memory:');
		const a = await mk(d, 'ann', ['selling', 'admin']);
		expect(await msg(() => setAreas(d, a.id, ['selling']))).toEqual({
			areas: 'Someone else needs Admin first.'
		});
		expect((await getUser(d, a.id))?.areas).toEqual(['selling', 'admin']);
	});

	it('with a second active Admin it succeeds', async () => {
		const d = openDb(':memory:');
		const a = await mk(d, 'ann', ['admin']);
		await mk(d, 'bob', ['admin']);
		expect(setAreas(d, a.id, ['selling']).areas).toEqual(['selling']);
	});

	it('a disabled Admin does not count as someone else', async () => {
		const d = openDb(':memory:');
		const a = await mk(d, 'ann', ['admin']);
		const b = await mk(d, 'bob', ['admin']);
		disableUser(d, b.id);
		expect(await msg(() => setAreas(d, a.id, ['selling']))).toEqual({
			areas: 'Someone else needs Admin first.'
		});
	});
});

describe('creatorNames', () => {
	it('maps ids to names, and says many only with more than one user row', async () => {
		const d = openDb(':memory:');
		const a = await createOwner(d, owner);
		expect(await creatorNames(d)).toEqual({ names: new Map([[a.id, 'Quinn']]), many: false });
		const b = await createUser(d, {
			username: 'cook1',
			displayName: 'Cook One',
			password: 'password123',
			areas: ['kitchen']
		});
		expect((await creatorNames(d)).many).toBe(true);
		disableUser(d, b.id);
		const { names, many } = await creatorNames(d);
		expect(many).toBe(true);
		expect(names.get(b.id)).toBe('Cook One');
	});
});

describe('creatorName', () => {
	const names = new Map([['u1', 'Quinn']]);
	it('names a known creator', () => expect(creatorName(names, 'u1')).toBe('Quinn'));
	it('gives null for no creator or an unknown one', () => {
		expect(creatorName(names, null)).toBeNull();
		expect(creatorName(names, 'gone')).toBeNull();
	});
});
