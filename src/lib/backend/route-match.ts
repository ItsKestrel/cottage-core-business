// Finds which page a path opens, the way SvelteKit's router does for this app's routes:
// `(group)` folders add no segment, `[name]` matches one segment, and a static segment wins
// over a param in the same place.

type Part = { param: string } | { text: string };

const PARAM = /^\[(\w+)\]$/;

function partsOf(routeId: string): Part[] {
	return routeId
		.split('/')
		.filter((s) => s !== '' && !(s.startsWith('(') && s.endsWith(')')))
		.map((s) => {
			const m = PARAM.exec(s);
			return m ? { param: m[1] } : { text: s };
		});
}

/** Static before param, segment by segment from the left. */
function compare(a: Part[], b: Part[]): number {
	for (let i = 0; i < Math.min(a.length, b.length); i++) {
		const pa = 'param' in a[i] ? 1 : 0;
		const pb = 'param' in b[i] ? 1 : 0;
		if (pa !== pb) return pa - pb;
	}
	return 0;
}

export function matchRoute(
	pathname: string,
	routeIds: string[]
): { routeId: string; params: Record<string, string> } | null {
	let segments: string[];
	try {
		segments = pathname
			.split('/')
			.filter((s) => s !== '')
			.map((s) => decodeURIComponent(s));
	} catch {
		return null;
	}
	const candidates = routeIds
		.map((routeId) => ({ routeId, parts: partsOf(routeId) }))
		.filter((c) => c.parts.length === segments.length)
		.sort((a, b) => compare(a.parts, b.parts));
	for (const { routeId, parts } of candidates) {
		const params: Record<string, string> = {};
		const ok = parts.every((p, i) => {
			if ('text' in p) return p.text === segments[i];
			params[p.param] = segments[i];
			return true;
		});
		if (ok) return { routeId, params };
	}
	return null;
}

/** Whether the route `routeId` sits under the layout `layoutId` (or is it). Groups count here. */
export function isUnder(routeId: string, layoutId: string): boolean {
	const route = routeId.split('/').filter(Boolean);
	const layout = layoutId.split('/').filter(Boolean);
	return layout.length <= route.length && layout.every((s, i) => s === route[i]);
}
