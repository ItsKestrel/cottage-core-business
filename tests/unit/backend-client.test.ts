import { stringify } from 'devalue';
import { backendLoad } from '../../src/lib/backend/client';

/**
 * A load event that records what the load reads, the way SvelteKit decides when to rerun it:
 * reading the URL or a param outside `untrack` makes the load depend on it.
 */
function loadEvent(path: string, params: Record<string, string>) {
	const real = new URL(path, 'http://localhost');
	const tracked = new Set<string>();
	let untracking = 0;
	const track = (what: string) => void (untracking || tracked.add(what));
	const url = {
		get pathname() {
			track('url.pathname');
			return real.pathname;
		},
		get search() {
			track('url.search');
			return real.search;
		},
		get searchParams() {
			track('url.search');
			return real.searchParams;
		}
	};
	const tracedParams = new Proxy(params, {
		get(t, k) {
			if (typeof k === 'string') track(`params.${k}`);
			return Reflect.get(t, k);
		},
		ownKeys(t) {
			track('params');
			return Reflect.ownKeys(t);
		}
	});
	const fetch = vi.fn(async (_input: string) =>
		Response.json({ type: 'data', data: stringify({ ok: true }) })
	);
	const event = {
		url,
		params: tracedParams,
		fetch,
		untrack<T>(fn: () => T): T {
			untracking++;
			try {
				return fn();
			} finally {
				untracking--;
			}
		}
	};
	return { event: event as any, tracked, fetch };
}

it('a page load depends on its URL and params, so it reruns when they change', async () => {
	const { event, tracked, fetch } = loadEvent('/orders/o1?tab=items', { id: 'o1' });
	expect(await backendLoad(event, 'page:/(app)/orders/[id]')).toEqual({ ok: true });
	expect(tracked.has('url.pathname')).toBe(true);
	expect(tracked.has('url.search')).toBe(true);
	const sent = new URL(fetch.mock.calls[0][0], 'http://localhost').searchParams;
	expect(sent.get('url')).toBe('/orders/o1?tab=items');
	expect(JSON.parse(sent.get('params')!)).toEqual({ id: 'o1' });
});

it('a layout load still sends the page it is for, but depends on neither URL nor params', async () => {
	const { event, tracked, fetch } = loadEvent('/orders/o1?tab=items', { id: 'o1' });
	expect(await backendLoad(event, 'layout:/(app)')).toEqual({ ok: true });
	expect([...tracked]).toEqual([]);
	const sent = new URL(fetch.mock.calls[0][0], 'http://localhost').searchParams;
	expect(sent.get('key')).toBe('layout:/(app)');
	expect(sent.get('url')).toBe('/orders/o1?tab=items');
	expect(JSON.parse(sent.get('params')!)).toEqual({ id: 'o1' });
});
