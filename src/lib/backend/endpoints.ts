// What the screens ask for beside page loads and actions: lookups while typing, stored photos, CSV
// files and the selling screen's queue. Each answer is shared by the web server's own endpoint and
// `answerEndpoint`, for a build with no server. Deciding who may ask is up to the host.
import { can } from '../areas';
import { runExclusive } from '../core/db/lock';
import type { CoreDb } from '../core/db/types';
import type { Files } from '../core/files';
import type { User } from '../core/users';
import { getExpense } from '../core/expenses/expenses';
import { readReceipt } from '../core/expenses/receipts';
import { barcodeScan, scanAnswer } from '../core/inventory/barcodes';
import { searchCustomers } from '../core/orders/customers';
import { photoResponse, type PhotoOwner } from '../core/photos';
import { getProduct } from '../core/products/products';
import { getRecipe } from '../core/recipes/recipes';
import { CSV_KINDS, csvFor, type CsvKind } from '../core/reports/csv';
import { applyOps } from '../core/selling/sync';
import { getSettings } from '../core/settings';
import { todayYmd } from '../dates';
import { parsePeriod } from '../report-period';
import { MAX_OPS } from '../sync-ops';

export type EndpointContext = {
	readonly db: CoreDb;
	readonly files: Files;
	readonly user: User | null;
	readonly fetch: typeof fetch;
};

const NO_STORE = { 'Cache-Control': 'no-store' };

/** A scanned code: the stock item it belongs to, or a looked-up name. */
export async function barcodeEndpoint(ctx: EndpointContext, query: URLSearchParams) {
	const scan = await runExclusive(() =>
		barcodeScan(ctx.db, query.get('code') ?? '', {
			// The list only routes; Add item looks the name up itself.
			lookup: query.get('lookup') !== '0'
		})
	);
	// The name lookup goes over the network: outside the lock, so other requests don't wait on it.
	return Response.json(await scanAnswer(scan, ctx.fetch));
}

/** Past customers for the New order name field. */
export const customersEndpoint = (ctx: EndpointContext, query: URLSearchParams) =>
	runExclusive(async () => {
		const timeZone = (await getSettings(ctx.db))?.timezone ?? 'UTC';
		const day = new Intl.DateTimeFormat('en-US', { timeZone, month: 'short', day: 'numeric' });
		const q = (query.get('q') ?? '').slice(0, 60);
		return Response.json(
			{
				customers: (await searchCustomers(ctx.db, q)).map((c) => ({
					name: c.name,
					phone: c.phone ?? '',
					email: c.email ?? '',
					notes: c.notes ?? '',
					lastOrderText: c.lastOrderAt ? `last order ${day.format(new Date(c.lastOrderAt))}` : ''
				}))
			},
			{ headers: NO_STORE }
		);
	});

/** A report's CSV file, or null when there is no such kind. */
export const exportEndpoint = (ctx: EndpointContext, kind: string, query: URLSearchParams) =>
	runExclusive(async () => {
		if (!(CSV_KINDS as readonly string[]).includes(kind)) return null;
		const today = todayYmd((await getSettings(ctx.db))?.timezone ?? 'UTC');
		const { filename, body } = await csvFor(ctx.db, kind as CsvKind, parsePeriod(query, today));
		return new Response(body, {
			headers: {
				'Content-Type': 'text/csv; charset=utf-8',
				'Content-Disposition': `attachment; filename="${filename}"`,
				...NO_STORE
			}
		});
	});

/** An expense's receipt photo, or null when it has none. */
export const receiptEndpoint = (ctx: EndpointContext, id: string) =>
	runExclusive(async () => {
		const e = await getExpense(ctx.db, id);
		if (!e?.receiptFile || !e.receiptMime) return null;
		const bytes = await readReceipt(ctx.files, e.receiptFile);
		if (!bytes) return null;
		return new Response(bytes as BodyInit, {
			headers: {
				'Content-Type': e.receiptMime,
				...NO_STORE,
				'X-Content-Type-Options': 'nosniff'
			}
		});
	});

/** A product's or recipe's photo, or null when it has none. */
export const photoEndpoint = (ctx: EndpointContext, owner: PhotoOwner, id: string) =>
	runExclusive(async () => {
		const row = await (owner === 'product' ? getProduct(ctx.db, id) : getRecipe(ctx.db, id));
		return row?.photo ? await photoResponse(ctx.files, row.photo) : null;
	});

/** The device's queued sales, giveaways and undos. */
export async function sellSyncEndpoint(ctx: EndpointContext, request: Request, userId: string) {
	if (!can(ctx.user?.areas ?? [], 'selling'))
		return new Response('No access to Selling', { status: 403, headers: NO_STORE });
	if (!(request.headers.get('content-type') ?? '').includes('application/json'))
		return new Response('Send JSON', { status: 415, headers: NO_STORE });
	// Read before the database lock, so a slow connection never holds it.
	let body: unknown;
	try {
		body = await request.json();
	} catch {
		body = null;
	}
	const ops = body && typeof body === 'object' ? (body as { ops?: unknown }).ops : undefined;
	if (!Array.isArray(ops) || ops.length > MAX_OPS)
		return new Response('Bad ops', { status: 400, headers: NO_STORE });
	const results = await runExclusive(() => applyOps(ctx.db, ops, { userId, now: Date.now() }));
	return Response.json({ results }, { headers: NO_STORE });
}

const notFound = () => new Response('Not found', { status: 404, headers: NO_STORE });

/** The answer for a path the screens request or link to, or null when it isn't one of these. */
export async function answerEndpoint(
	request: Request,
	ctx: EndpointContext
): Promise<Response | null> {
	const { pathname, searchParams } = new URL(request.url);
	if (request.method === 'POST')
		return pathname === '/sell/sync'
			? await sellSyncEndpoint(ctx, request, ctx.user?.id ?? '')
			: null;
	if (request.method !== 'GET') return null;
	if (pathname === '/inventory/barcode') return await barcodeEndpoint(ctx, searchParams);
	if (pathname === '/orders/customers') return await customersEndpoint(ctx, searchParams);
	let m = /^\/reports\/export\/([^/]+)$/.exec(pathname);
	if (m) return (await exportEndpoint(ctx, m[1], searchParams)) ?? notFound();
	m = /^\/expenses\/([^/]+)\/receipt$/.exec(pathname);
	if (m) return (await receiptEndpoint(ctx, m[1])) ?? notFound();
	m = /^\/(products|recipes|make)\/([^/]+)\/photo$/.exec(pathname);
	if (m) {
		const owner = m[1] === 'products' ? 'product' : 'recipe';
		return (await photoEndpoint(ctx, owner, m[2])) ?? notFound();
	}
	return null;
}
