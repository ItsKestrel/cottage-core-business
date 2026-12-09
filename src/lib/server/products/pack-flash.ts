import type { Cookies } from '@sveltejs/kit';
import {
	ORDER_FLASH_COOKIE,
	PACK_FLASH_COOKIE,
	type PackFlash
} from '../../core/products/pack-view';

/** The flash a pack left, once: it's deleted as it's read. Null when there's none or it isn't ours. */
export const takePackFlash = (cookies: Cookies) =>
	takeFlash(cookies, PACK_FLASH_COOKIE, '/package');

/** Same, for a pack made for an order: read by the order page. */
export const takeOrderFlash = (cookies: Cookies) =>
	takeFlash(cookies, ORDER_FLASH_COOKIE, '/orders');

function takeFlash(cookies: Cookies, name: string, path: string): PackFlash | null {
	const raw = cookies.get(name);
	if (raw === undefined) return null;
	cookies.delete(name, { path });
	try {
		const v: unknown = JSON.parse(raw);
		if (!v || typeof v !== 'object') return null;
		const { message, warnings } = v as Record<string, unknown>;
		if (typeof message !== 'string') return null;
		return {
			message: message.slice(0, 200),
			warnings: Array.isArray(warnings)
				? warnings.filter((w): w is string => typeof w === 'string').slice(0, 10)
				: []
		};
	} catch {
		return null;
	}
}
