// The test build's transport: every request is answered in the page, by the same code the web
// server runs.
import { dispatchAction, dispatchLoad, type MakeEvent } from '../backend/dispatch';
import { answerEndpoint } from '../backend/endpoints';
import { decodeFlash, encodeFlash } from '../backend/flash';
import type { Flash } from '../backend/types';
import { USER, openDb } from '../local/db';
import { files } from '../local/files';
import { session } from '../local/session';
import type { Transport } from './types';

const flashes = new Map<string, string>();
const flashAt = (url: URL): Flash => ({
	set: (name, value, path) => void flashes.set(name, encodeFlash(value, path)),
	take(name) {
		const raw = flashes.get(name);
		if (raw === undefined) return undefined;
		const flash = decodeFlash(raw, url.pathname);
		if (flash === 'elsewhere') return undefined;
		flashes.delete(name);
		return flash?.value;
	}
});

async function answer(path: string, init?: RequestInit): Promise<Response> {
	const url = new URL(path, location.origin);
	if (['/health', '/keepalive', '/make/keepalive'].includes(url.pathname))
		return new Response(null, { status: 204 });
	const db = await openDb();
	const makeEvent: MakeEvent = (routeId, params, page, isDataRequest) => ({
		db,
		files,
		url: page,
		params,
		routeId,
		user: USER,
		isDataRequest,
		flash: flashAt(page),
		selling: session,
		host: {
			singleUser: true,
			backupWarnings: () => [],
			backupStatus: () => ({ state: 'never', text: 'Never' }),
			signedInDevices: () => 1,
			devicePref: (name) => localStorage.getItem(name) ?? undefined,
			checkPin: async () => 'ok',
			pinTriesLeft: () => 5
		}
	});
	const target = () => new URL(url.searchParams.get('url') ?? '/', location.origin);
	if (url.pathname === '/api/load')
		return Response.json(
			await dispatchLoad(
				url.searchParams.get('key') ?? '',
				target(),
				url.searchParams.get('data') === '1',
				makeEvent
			)
		);
	if (url.pathname === '/api/action')
		return Response.json(
			await dispatchAction(target(), async () => init?.body as FormData, makeEvent)
		);
	return (
		(await answerEndpoint(new Request(url, init), {
			db,
			files,
			user: USER,
			fetch: () => Promise.reject(new Error('No lookups in tests'))
		})) ?? new Response('Not found', { status: 404 })
	);
}

export const transport: Transport = {
	request: answer,
	async image(path) {
		const res = await answer(path);
		if (!res.ok) throw new Error(`No image at ${path}`);
		const src = URL.createObjectURL(await res.blob());
		return { src, release: () => URL.revokeObjectURL(src) };
	}
};
