// Caches Selling mode only: the built code, /sell and its data, and the offline page.
// No reports, costs or other records are ever cached on a device.
import { self } from '$app/service-worker';
import { immutable, assets } from '$app/manifest';
import { version } from '$app/env';
import {
	APP_PREFIX,
	SELL_TIMEOUT_MS,
	SELL_PREFIX,
	cachesToDelete,
	dataIsCacheable,
	isLoginPage,
	offlineStart,
	routeOf,
	sellDataKey,
	useCachedInstead
} from '../lib/offline/sw-policy';

const APP = APP_PREFIX + version;
const SELL = SELL_PREFIX + version;
const OFFLINE = '/offline.html';
const SELL_PAGE = '/sell';
/** Where an older version kept /sell's data (before /sell loaded through /api/load). */
const OLD_SELL_DATA = '/sell/__data.json';

const abs = (p: string) => '/' + p.replace(/^\//, '');
const PRECACHE = [
	...immutable.map((f) => abs(f.path)),
	...assets.map((f) => abs(f.path)).filter((p) => p === OFFLINE || p.startsWith('/icons/'))
];
const ASSETS = new Set(PRECACHE);

self.addEventListener('install', (event) => {
	// No skipWaiting: a new version takes over only once every tab has closed.
	event.waitUntil(caches.open(APP).then((cache) => cache.addAll(PRECACHE)));
});

/** Deletes other versions' caches, but only once this version holds /sell. */
async function cleanup() {
	const newHasSell = !!(await (await caches.open(SELL)).match(SELL_PAGE));
	const old = cachesToDelete(await caches.keys(), version, newHasSell);
	await Promise.all(old.map((name) => caches.delete(name)));
}

/** Signed out (by hand, remotely, or an expired session): no cached selling data stays. */
async function clearSell() {
	const names = await caches.keys();
	await Promise.all(names.filter((n) => n.startsWith(SELL_PREFIX)).map((n) => caches.delete(n)));
}

self.addEventListener('activate', (event) => {
	event.waitUntil(self.clients.claim().then(cleanup));
});

async function offlinePage(): Promise<Response> {
	return (await caches.match(OFFLINE)) ?? Response.error();
}

/** Hashed files never change, so any version's copy is right (an old cached /sell needs its own). */
async function asset(request: Request): Promise<Response> {
	return (await caches.match(request)) ?? fetch(request);
}

/** Stores a good /sell answer. A redirect (to /login, /unlock or /sell/enter) never is. */
async function store(res: Response, key: string, isData: boolean) {
	if (!res.ok || res.redirected) return;
	if (isData) {
		try {
			if (!dataIsCacheable(await res.clone().json())) return;
		} catch {
			return;
		}
	}
	await (await caches.open(SELL)).put(key, res.clone());
	if (!isData) await cleanup();
}

/** This version's copy first, then an older version's (an update that activated offline). */
async function cachedSell(key: string): Promise<Response | undefined> {
	return (await (await caches.open(SELL)).match(key)) ?? (await caches.match(key));
}

const timeout = (ms: number) =>
	new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), ms));

async function sell(
	event: FetchEvent,
	request: Request,
	key: string,
	isData: boolean
): Promise<Response> {
	const cached = await cachedSell(key);
	const network = fetch(request).then(async (res) => {
		// A full or failing cache must never turn a good answer into the offline page.
		try {
			await store(res, key, isData);
		} catch {
			// Not cached this time: the next good answer tries again.
		}
		return res;
	});
	// A slow answer still refreshes the cache after the cached copy has been served.
	event.waitUntil(network.catch(() => {}));
	const settled = network.catch(() => 'error' as const);
	// With nothing cached, keep waiting on the network: there is nothing better to show.
	const outcome = cached ? await Promise.race([settled, timeout(SELL_TIMEOUT_MS)]) : await settled;
	if (cached && useCachedInstead(outcome, true)) return cached;
	if (outcome === 'error' || outcome === 'timeout') return offlinePage();
	return outcome;
}

/**
 * An older version's /sell, served after an update that activated offline, asks for its data the
 * old way. Only that version's cache holds an answer it can read (this server's would not fit it),
 * so the cached copy comes first. Once this version holds /sell, those caches are gone, the old
 * page is no longer served, and this goes to the network.
 */
async function oldSellData(request: Request): Promise<Response> {
	return (await caches.match(OLD_SELL_DATA)) ?? fetch(request);
}

/** A redirect, not /sell's HTML at the start page's address, so the router sees the right route. */
const toSell = () => Response.redirect(new URL(SELL_PAGE, self.location.origin).href, 302);

/**
 * Opening the app: when this device holds a selling screen, a missing or weak signal goes to it
 * after the same wait /sell gives the network. With Wi-Fi off, Android leaves the request hanging
 * rather than failing, so a thrown error alone is not enough.
 */
async function start(request: Request): Promise<Response | 'sell'> {
	if (self.navigator.onLine === false) return 'sell';
	const outcome = await Promise.race([
		fetch(request).catch(() => 'error' as const),
		timeout(SELL_TIMEOUT_MS)
	]);
	return outcome === 'error' || outcome === 'timeout' || useCachedInstead(outcome, true)
		? 'sell'
		: outcome;
}

async function navigate(request: Request): Promise<Response> {
	let res: Response;
	if (offlineStart(new URL(request.url)) && (await cachedSell(SELL_PAGE))) {
		const outcome = await start(request);
		if (outcome === 'sell') return toSell();
		res = outcome;
	} else {
		try {
			res = await fetch(request);
		} catch {
			return offlinePage();
		}
	}
	if (isLoginPage(new URL(res.url || request.url)) && res.ok) await clearSell();
	return res;
}

/** The login page reached by the client router (a remote sign-out or an expired session). */
async function loginData(request: Request): Promise<Response> {
	const res = await fetch(request);
	try {
		if (res.ok && dataIsCacheable(await res.clone().json())) await clearSell();
	} catch {
		// Not JSON: nothing to decide.
	}
	return res;
}

self.addEventListener('fetch', (event) => {
	const { request } = event;
	const url = new URL(request.url);
	const route = routeOf(url, request, self.location.origin, ASSETS);
	if (route === 'asset') event.respondWith(asset(request));
	else if (route === 'sell-page') event.respondWith(sell(event, request, SELL_PAGE, false));
	else if (route === 'sell-data') event.respondWith(sell(event, request, sellDataKey(url), true));
	else if (route === 'old-sell-data') event.respondWith(oldSellData(request));
	else if (route === 'login-data') event.respondWith(loginData(request));
	else if (route === 'navigate') event.respondWith(navigate(request));
});
