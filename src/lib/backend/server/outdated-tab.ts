// A tab opened before an update keeps running the old version's code. Pages used to load and save
// on their own addresses (`__data.json`, `?/action`) and now go through /api/load and /api/action,
// so without help an old tab draws pages with no data and loses what was typed in a form.
import type { RequestEvent } from '@sveltejs/kit';
import type { LoadResult } from '../run';
import { pageModules } from '../registry';

const isBackendPage = (routeId: string | null) =>
	routeId !== null && Object.hasOwn(pageModules, routeId);

/**
 * True when a data request wants data its page no longer loads on the server. SvelteKit marks what
 * it wants with a digit per layout, then the page: only the root layout and the pages without a
 * backend file still have any, so this version's own code never asks for the rest.
 */
export function asksForMovedData(routeId: string | null, requested: URL): boolean {
	const wanted = requested.searchParams.get('x-sveltekit-invalidated');
	if (routeId === null || !wanted) return false;
	return wanted.slice(1, -1).includes('1') || (wanted.endsWith('1') && isBackendPage(routeId));
}

const NO_STORE = { 'Cache-Control': 'no-store' };

/**
 * The answer to a request only an old tab makes, or null. Access to the page is already decided.
 * - Page data: a failure makes the old code check for a new version and open the page afresh.
 * - A selling screen's data: the data itself, see `sellData`.
 * - A form: the page's action runs, and answers in the form the old code reads.
 */
export async function answerOutdatedTab(
	event: RequestEvent,
	resolve: (event: RequestEvent) => Response | Promise<Response>
): Promise<Response | null> {
	const { request, url } = event;
	if (event.isDataRequest) {
		const routeId = event.route.id;
		const requested = new URL(request.url);
		if (!asksForMovedData(routeId, requested)) return null;
		if (routeId === '/sell' || routeId === '/sell/leftovers')
			return sellData(event, routeId, requested, await resolve(event));
		return new Response(null, { status: 503, headers: NO_STORE });
	}
	if (
		request.method === 'POST' &&
		request.headers.get('x-sveltekit-action') === 'true' &&
		isBackendPage(event.route.id)
	)
		return event.fetch(`/api/action?${new URLSearchParams({ url: url.pathname + url.search })}`, {
			method: 'POST',
			headers: { 'Content-Type': request.headers.get('content-type') ?? '' },
			body: await request.arrayBuffer()
		});
	return null;
}

/**
 * An open selling screen asks again after each sync. Opening it afresh would lose the sale being
 * rung up, and a failure would put its saved copy's older stock back on screen, so it gets current
 * data: SvelteKit's own answer, with the layout's and page's data filled in.
 */
async function sellData(
	event: RequestEvent,
	routeId: string,
	requested: URL,
	own: Response
): Promise<Response> {
	const answer = await own.json();
	if (answer.type !== 'data') return Response.json(answer, { headers: NO_STORE });
	const wanted = requested.searchParams.get('x-sveltekit-invalidated') ?? '';
	const url = event.url.pathname + event.url.search;
	// The root layout, the selling layout, then the page.
	for (const [i, key] of [
		[1, 'layout:/sell'],
		[2, `page:${routeId}`]
	] as const) {
		if (wanted[i] !== '1') continue;
		const res = await event.fetch(
			`/api/load?${new URLSearchParams({ key, url, params: '{}', data: '1' })}`
		);
		const result = (await res.json()) as LoadResult;
		if (result.type === 'redirect') return Response.json(result, { headers: NO_STORE });
		answer.nodes[i] =
			result.type === 'data'
				? {
						type: 'data',
						data: JSON.parse(result.data as string),
						uses: i === 2 ? { dependencies: ['app:sell'] } : {}
					}
				: { type: 'error', error: result.error };
	}
	return Response.json(answer, { headers: NO_STORE });
}
