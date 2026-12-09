import { error, fail, redirect } from '@sveltejs/kit';
import { handler } from '../../src/lib/backend/action';
import { runAction, runLoad } from '../../src/lib/backend/run';
import type { ActionDataOf, BackendEvent, LoadDataOf } from '../../src/lib/backend/types';
import { ValidationError } from '../../src/lib/core/errors';
import { openTestDb } from './helpers/db';
import { testEvent } from './helpers/event';

let e: BackendEvent;
beforeEach(async () => {
	e = testEvent({ db: await openTestDb(), url: '/things?tab=a' });
});

const withForm = (values: Record<string, string>, url = '/things?/save') => {
	const formData = new FormData();
	for (const [k, v] of Object.entries(values)) formData.set(k, v);
	return { ...e, url: new URL(`http://localhost${url}`), formData };
};

describe('runLoad', () => {
	it('gives the data a load returns', async () => {
		expect(await runLoad(() => ({ n: 1 }), e)).toEqual({ type: 'data', data: { n: 1 } });
		expect(await runLoad(async () => undefined, e)).toEqual({ type: 'data', data: null });
	});

	it('turns a thrown redirect into a redirect result', async () => {
		expect(
			await runLoad(() => {
				redirect(303, '/x');
			}, e)
		).toEqual({ type: 'redirect', status: 303, location: '/x' });
	});

	it('turns a thrown error into an error result with its status and body', async () => {
		expect(
			await runLoad(() => {
				error(404, 'Order not found');
			}, e)
		).toEqual({ type: 'error', status: 404, error: { status: 404, message: 'Order not found' } });
	});

	it('logs an unexpected throw and answers 500 with no details', async () => {
		const log = vi.spyOn(console, 'error').mockImplementation(() => {});
		const r = await runLoad(() => {
			throw new Error('secret detail');
		}, e);
		expect(r).toEqual({
			type: 'error',
			status: 500,
			error: { status: 500, message: 'Internal Error' }
		});
		expect(log).toHaveBeenCalledOnce();
		log.mockRestore();
	});
});

describe('runAction', () => {
	const actions = {
		save: handler('save', (data) => {
			if (!data.get('name')) throw new ValidationError({ name: 'Required' });
		}),
		go: () => redirect(303, '/done'),
		broken: () => {
			throw new Error('boom');
		},
		denied: () => error(403, 'Nope'),
		plain: () => fail(422, { why: 'x' })
	};

	it('gives success with the action location (no action key)', async () => {
		expect(
			await runAction(actions, 'save', withForm({ name: 'Quinn' }, '/things?tab=a&/save'))
		).toEqual({
			type: 'success',
			status: 200,
			data: { action: 'save', ok: true },
			location: '/things?tab=a'
		});
	});

	it('turns a ValidationError from a handler into a 400 failure', async () => {
		expect(await runAction(actions, 'save', withForm({ id: '', name: '' }))).toEqual({
			type: 'failure',
			status: 400,
			data: { action: 'save', id: '', fields: { name: 'Required' }, values: { id: '', name: '' } },
			location: '/things'
		});
		const r = await runAction(actions, 'save', withForm({ name: '' }));
		expect(r).toMatchObject({
			type: 'failure',
			status: 400,
			data: { action: 'save', id: null, fields: { name: 'Required' }, values: { name: '' } }
		});
	});

	it('passes a returned fail() through', async () => {
		expect(await runAction(actions, 'plain', withForm({}))).toMatchObject({
			type: 'failure',
			status: 422,
			data: { why: 'x' }
		});
	});

	it('turns a thrown redirect into a redirect result', async () => {
		expect(await runAction(actions, 'go', withForm({}))).toEqual({
			type: 'redirect',
			status: 303,
			location: '/done'
		});
	});

	it('turns a thrown error into an error result', async () => {
		expect(await runAction(actions, 'denied', withForm({}))).toMatchObject({
			type: 'error',
			status: 403,
			error: { status: 403, message: 'Nope' }
		});
	});

	it('logs an unexpected throw and answers 500', async () => {
		const log = vi.spyOn(console, 'error').mockImplementation(() => {});
		expect(await runAction(actions, 'broken', withForm({}))).toMatchObject({
			type: 'error',
			status: 500,
			error: { status: 500, message: 'Internal Error' }
		});
		expect(log).toHaveBeenCalledOnce();
		log.mockRestore();
	});

	it('answers 404 for an unknown action, and never reaches inherited keys', async () => {
		expect(await runAction(actions, 'nope', withForm({}))).toMatchObject({
			type: 'error',
			status: 404
		});
		expect(await runAction(actions, 'toString', withForm({}))).toMatchObject({
			type: 'error',
			status: 404
		});
	});
});

describe('types', () => {
	it('LoadDataOf and ActionDataOf describe what pages receive', () => {
		const load = async () => ({ items: [1, 2] });
		expectTypeOf<LoadDataOf<typeof load>>().toEqualTypeOf<{ items: number[] }>();

		const acts = {
			save: handler('save', () => {}),
			drop: () => fail(400, { reason: 'x' as const }),
			go: async (): Promise<void> => {}
		};
		type Data = ActionDataOf<typeof acts>;
		expectTypeOf<Data>().toEqualTypeOf<
			| { action: 'save'; ok: true }
			| {
					action: 'save';
					id: string | null;
					fields: Record<string, string>;
					values: Record<string, string>;
			  }
			| { reason: 'x' }
			| undefined
		>();
		expect(Object.keys(acts)).toEqual(['save', 'drop', 'go']);
	});
});
