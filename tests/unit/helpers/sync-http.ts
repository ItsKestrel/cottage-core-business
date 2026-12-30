// Requests to the /sync endpoints, through the server hook as a real one comes.
import type { RequestEvent } from '@sveltejs/kit';
import { handle } from '../../../src/hooks.server';
import type { ConnectAnswer } from '../../../src/lib/sync/types';
import { ourVersion } from '../../../src/lib/server/sync/http';

type Handler = (event: never) => Response | Promise<Response>;
const handlers = import.meta.glob<Record<string, Handler>>(
	'../../../src/routes/sync/**/+server.ts'
);

type Options = {
	method?: string;
	token?: string;
	headers?: Record<string, string>;
	body?: unknown;
	origin?: string;
	cookies?: Record<string, string>;
	ip?: string;
};

export async function syncRequest(path: string, o: Options = {}): Promise<Response> {
	const url = new URL(path, o.origin ?? 'https://bakery.example');
	const method = o.method ?? (o.body === undefined ? 'GET' : 'POST');
	const raw = o.body instanceof Uint8Array;
	const request = new Request(url, {
		method,
		headers: {
			...(o.body === undefined
				? {}
				: { 'content-type': raw ? 'application/octet-stream' : 'application/json' }),
			...(o.token ? { authorization: `Bearer ${o.token}` } : {}),
			...o.headers
		},
		body: raw ? (o.body as BodyInit) : o.body === undefined ? undefined : JSON.stringify(o.body)
	});
	const jar = new Map(Object.entries(o.cookies ?? {}));
	const event = {
		url,
		request,
		params: {},
		locals: {},
		getClientAddress: () => o.ip ?? '10.0.0.1',
		cookies: {
			get: (k: string) => jar.get(k),
			set: (k: string, v: string) => void jar.set(k, v),
			delete: (k: string) => void jar.delete(k)
		}
	} as unknown as RequestEvent;
	const resolve = async (e: RequestEvent) => {
		for (const [file, load] of Object.entries(handlers)) {
			const names: string[] = [];
			const pattern = file
				.replace('../../../src/routes', '')
				.replace('/+server.ts', '')
				.replace(/\[(\w+)\]/g, (_, n) => (names.push(n), '([^/]+)'));
			const found = new RegExp(`^${pattern}$`).exec(url.pathname);
			const run = found && (await load())[method];
			if (!run) continue;
			const params = Object.fromEntries(names.map((n, i) => [n, decodeURIComponent(found[i + 1])]));
			return await run({ ...e, params } as never);
		}
		return new Response('Not found', { status: 404 });
	};
	return await (handle as unknown as (i: object) => Promise<Response>)({ event, resolve });
}

export const connectBody = (over: Record<string, unknown> = {}) => ({
	username: 'quinn',
	password: 'password123',
	deviceId: 'device-0001',
	label: "Quinn's phone",
	version: ourVersion(),
	...over
});

export async function connect(over: Record<string, unknown> = {}): Promise<ConnectAnswer> {
	const r = await syncRequest('/sync/connect', { body: connectBody(over) });
	if (r.status !== 200) throw new Error(`${r.status} ${await r.text()}`);
	return await r.json();
}
