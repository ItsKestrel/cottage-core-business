// A connected device: acts on its own copy of the records and keeps what it did to send.
import { isActionFailure, isRedirect } from '@sveltejs/kit';
import { resolveAction } from '../../../src/lib/backend/dispatch';
import { newScope, runInScope } from '../../../src/lib/core/action-scope';
import type { CoreDb } from '../../../src/lib/core/db/types';
import { withTransaction } from '../../../src/lib/core/db/transaction';
import { takeDueSupplies } from '../../../src/lib/core/events/supplies';
import type { Files } from '../../../src/lib/core/files';
import { applyOp } from '../../../src/lib/core/selling/sync';
import { setRecording } from '../../../src/lib/sync/tables';
import type { SyncOp } from '../../../src/lib/sync-ops';
import { captureBasis } from '../../../src/lib/sync/basis';
import { perform, type PerformContext } from '../../../src/lib/sync/perform';
import { recordForm } from '../../../src/lib/sync/records';
import { RULES, ruleKey } from '../../../src/lib/sync/rules';
import {
	SYNC_VERSION,
	type Answer,
	type DeviceAction,
	type Fields,
	type Held
} from '../../../src/lib/sync/types';
import { copyTestDb } from './db';
import { QUINN, testEvent } from './event';
import { memoryFiles } from './memory-files';

export type Sent = Record<string, Uint8Array>;

/** Runs a page's action as a person at that host would. Throws what the form would say. */
export async function actOn(
	db: CoreDb,
	files: Files,
	url: string,
	fields: Fields,
	o: { userId?: string; sent?: Sent } = {}
): Promise<void> {
	const target = resolveAction(new URL(url, 'http://localhost'));
	if (!target) throw new Error(`No action at ${url}`);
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
		user: { ...QUINN, id: o.userId ?? 'quinn' },
		formData
	});
	try {
		const r = await target.action(e);
		if (isActionFailure(r)) throw new Error(`${url}: ${JSON.stringify(r.data)}`);
	} catch (err) {
		if (!isRedirect(err)) throw err;
	}
}

export type TestDevice = Awaited<ReturnType<typeof testDevice>>;

export async function testDevice(server: CoreDb, serverFiles: Files, id = 'phone-1') {
	const db = await copyTestDb(server);
	await setRecording(db, true);
	const files = memoryFiles();
	for (const area of ['photos', 'receipts'] as const)
		for (const name of await serverFiles.list(area))
			await files.write(area, name, (await serverFiles.read(area, name))!);
	const queue: DeviceAction[] = [];
	const uploads = new Map<string, Uint8Array>();
	const held: Held = { ids: [], records: [] };

	const queued = (a: DeviceAction): DeviceAction => {
		queue.push(a);
		return a;
	};
	const device = {
		id,
		db,
		files,
		queue,
		uploads,
		held,
		/** Posts a form on the device. */
		async act(
			url: string,
			fields: Fields = [],
			o: { at?: number; sent?: Sent } = {}
		): Promise<DeviceAction & { kind: 'form' }> {
			const target = resolveAction(new URL(url, 'http://localhost'))!;
			const rule = RULES[ruleKey(target.routeId, target.name)];
			const info = { params: target.params, fields };
			const ref =
				rule.class === 'edits'
					? rule.record(info)
					: rule.class === 'adds'
						? rule.expects?.(info)
						: undefined;
			const before = ref ? await recordForm(db, files, ref) : undefined;
			const spec = rule.class === 'adds' ? rule.basis?.(info) : undefined;
			const basis = spec && (await captureBasis(db, spec));
			const scope = newScope({ now: o.at ?? Date.now() });
			await runInScope(scope, () => actOn(db, files, url, fields, { sent: o.sent }));
			const action = {
				id: crypto.randomUUID(),
				at: scope.now,
				version: SYNC_VERSION,
				made: scope.made,
				kind: 'form' as const,
				url,
				fields,
				files: Object.keys(o.sent ?? {}).map((field) => ({
					field,
					name: 'photo.jpg',
					type: 'image/jpeg'
				})),
				...(ref ? { before } : {}),
				...(basis ? { basis } : {})
			};
			for (const [field, bytes] of Object.entries(o.sent ?? {}))
				uploads.set(`${action.id}/${field}`, bytes);
			return queued(action) as DeviceAction & { kind: 'form' };
		},
		async sell(op: SyncOp, at = Date.now()): Promise<DeviceAction> {
			const scope = newScope({ now: at });
			await runInScope(scope, () =>
				withTransaction(db, (t) => applyOp(t, op, { userId: 'quinn', now: at }))
			);
			return queued({
				id: crypto.randomUUID(),
				at,
				version: SYNC_VERSION,
				made: scope.made,
				kind: 'sell',
				op
			});
		},
		async takeDue(today: string, at = Date.now()): Promise<DeviceAction> {
			const scope = newScope({ now: at });
			await runInScope(scope, () => takeDueSupplies(db, today, at));
			return queued({
				id: crypto.randomUUID(),
				at,
				version: SYNC_VERSION,
				made: scope.made,
				kind: 'due-supplies',
				today
			});
		}
	};
	return device;
}

/** Performs an action on the server as it would arrive there. */
export async function performOn(
	server: CoreDb,
	files: Files,
	device: Pick<TestDevice, 'id' | 'held' | 'uploads'>,
	action: DeviceAction,
	over: Partial<PerformContext> = {}
): Promise<Answer> {
	return await perform(
		{
			db: server,
			files,
			deviceId: device.id,
			user: QUINN,
			now: Date.now(),
			clockOffset: 0,
			held: device.held,
			upload: async (id, field) => device.uploads.get(`${id}/${field}`) ?? null,
			...over
		},
		JSON.parse(JSON.stringify(action))
	);
}

/** Sends everything waiting, in order. */
export async function sendAll(
	server: CoreDb,
	files: Files,
	device: Pick<TestDevice, 'id' | 'held' | 'uploads' | 'queue'>,
	over: Partial<PerformContext> = {}
): Promise<Answer[]> {
	const answers: Answer[] = [];
	for (const a of device.queue.splice(0))
		answers.push(await performOn(server, files, device, a, over));
	return answers;
}
