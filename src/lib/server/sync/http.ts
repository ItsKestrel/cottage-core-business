// What every /sync endpoint shares: who is asking, and how it says no.
import { json, type RequestEvent } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { syncDevices } from '../../core/db/schema';
import type { CoreDb } from '../../core/db/types';
import type { User } from '../../core/users';
import { SYNC_VERSION, type RefusalCode, type SyncVersion } from '../../sync/types';
import { journalLastWhen } from '../db/migrations';
import { deviceOf, syncIds, type DeviceRow } from './devices';

/** Ends a sync request with an answer the device understands. */
export class SyncRefusal extends Error {
	constructor(
		readonly status: number,
		readonly code: RefusalCode,
		message: string,
		readonly more: { older?: 'server' | 'device' } = {}
	) {
		super(message);
	}
}

const NO_STORE = { 'Cache-Control': 'no-store' };
export const answerJson = (body: unknown): Response => json(body, { headers: NO_STORE });

/** An endpoint whose refusals go back as `{ code, message }`. */
export function syncEndpoint(
	fn: (event: RequestEvent) => Promise<Response>
): (event: RequestEvent) => Promise<Response> {
	return async (event) => {
		try {
			httpsOnly(event.url);
			return await fn(event);
		} catch (e) {
			if (!(e instanceof SyncRefusal)) throw e;
			return json(
				{ code: e.code, message: e.message, ...e.more },
				{ status: e.status, headers: NO_STORE }
			);
		}
	};
}

/** The token opens everything, so it never travels in the clear. */
function httpsOnly(url: URL): void {
	if (url.protocol === 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
		return;
	throw new SyncRefusal(400, 'https', 'Connecting a device needs an https:// address');
}

export const badRequest = (message = 'Bad request'): SyncRefusal =>
	new SyncRefusal(400, 'bad-request', message);

export type Obj = Record<string, unknown>;
export const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

/** The request's JSON object. */
export async function bodyOf(event: RequestEvent): Promise<Obj> {
	const body: unknown = await event.request.json().catch(() => null);
	if (!isObj(body)) throw badRequest();
	return body;
}

export const ourVersion = (): SyncVersion => ({
	migration: journalLastWhen(),
	actions: SYNC_VERSION
});

export function checkVersion(theirs: unknown): void {
	if (!isObj(theirs) || !Number.isInteger(theirs.migration) || !Number.isInteger(theirs.actions))
		throw badRequest();
	const ours = ourVersion();
	const ahead =
		ours.migration - (theirs.migration as number) || ours.actions - (theirs.actions as number);
	if (!ahead) return;
	const older = ahead < 0 ? 'server' : 'device';
	throw new SyncRefusal(
		409,
		'version',
		older === 'server'
			? 'The server needs updating to the version on this device'
			: 'This device needs updating to the version on the server',
		{ older }
	);
}

const tokenIn = (request: Request) =>
	/^Bearer ([\w-]{20,200})$/.exec(request.headers.get('authorization') ?? '')?.[1] ?? '';

/** The device whose token this is. The caller holds runExclusive. */
export async function deviceIn(
	db: CoreDb,
	event: RequestEvent
): Promise<{ device: DeviceRow; user: User }> {
	const found = await deviceOf(db, tokenIn(event.request));
	if (!found)
		throw new SyncRefusal(401, 'disconnected', 'This device is no longer connected to the server');
	return found;
}

/**
 * The device asking, once it's known to be the same version as the server and to have a copy of
 * these records. The caller holds runExclusive.
 */
export async function deviceRequest(
	db: CoreDb,
	event: RequestEvent,
	body: { version?: unknown; identity?: unknown }
): Promise<{ device: DeviceRow; user: User }> {
	const found = await deviceIn(db, event);
	checkVersion(body.version);
	if (body.identity !== (await syncIds(db)).identity)
		throw new SyncRefusal(
			409,
			'restored',
			"The server's records were restored or replaced. Connect again"
		);
	const lastSyncAt = Date.now();
	await db.update(syncDevices).set({ lastSyncAt }).where(eq(syncDevices.id, found.device.id)).run();
	return found;
}

/** Version and identity from the headers of a request whose body isn't JSON. */
export function headersOf(event: RequestEvent): { version: unknown; identity: unknown } {
	let version: unknown = null;
	try {
		version = JSON.parse(event.request.headers.get('x-sync-version') ?? 'null');
	} catch {
		// refused as a bad request
	}
	return { version, identity: event.request.headers.get('x-sync-identity') };
}
