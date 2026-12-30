import {
	clock,
	currentScope,
	newId,
	newScope,
	reuseId,
	runInScope
} from '../../src/lib/core/action-scope';

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const C = '00000000-0000-4000-8000-00000000000c';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

it('uses the given id for the same label and count, whatever else is made between', async () => {
	const scope = newScope({ now: 1, given: { order: [A], 'order-line': [B, C] } });
	const ids = await runInScope(scope, async () => [
		newId('order-line'),
		newId('customer'),
		newId('order'),
		newId('order-line'),
		newId('order')
	]);
	expect(ids).toEqual([B, expect.stringMatching(UUID), A, C, expect.stringMatching(UUID)]);
	expect(scope.made).toEqual({
		'order-line': [B, C],
		customer: [ids[1]],
		order: [A, ids[4]]
	});
});

it('makes a fresh id when none was given, and records it in made', async () => {
	const scope = newScope({ now: 1 });
	const id = await runInScope(scope, async () => newId('order'));
	expect(id).toMatch(UUID);
	expect(scope.made).toEqual({ order: [id] });
	expect(newId('order')).not.toBe(newId('order'));
});

it("clock() is the scope's time inside and the real time outside", async () => {
	expect(await runInScope(newScope({ now: 1234 }), async () => clock())).toBe(1234);
	expect(Math.abs(clock() - Date.now())).toBeLessThan(1000);
});

it('a scope ends when its action throws', async () => {
	const run = runInScope(newScope({ now: 1 }), async () => {
		throw new Error('no');
	});
	await expect(run).rejects.toThrow('no');
	expect(currentScope()).toBeNull();
});

it('a second scope inside one is refused, and the first goes on', async () => {
	await runInScope(newScope({ now: 7 }), async () => {
		await expect(runInScope(newScope({ now: 8 }), async () => 1)).rejects.toThrow(
			'An action is already running'
		);
		expect(clock()).toBe(7);
	});
});

describe('records found again by name', () => {
	const given = { 'customer:robin': [A], 'customer:ana': [B] };

	it('a key keeps the other ids in place when one record is already there', async () => {
		const scope = newScope({ now: 1, given });
		const ana = await runInScope(scope, async () => {
			reuseId('customer', 'robin', C);
			return newId('customer', 'ana');
		});
		expect(ana).toBe(B);
		expect(scope.reused).toEqual([{ from: A, to: C }]);
	});

	it('says nothing when no id was given for it, or it is the same one', async () => {
		const scope = newScope({ now: 1, given });
		await runInScope(scope, async () => {
			reuseId('customer', 'quinn', C);
			reuseId('customer', 'ana', B);
		});
		expect(scope.reused).toEqual([]);
		expect(() => reuseId('customer', 'ana', B)).not.toThrow();
	});
});
