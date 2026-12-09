import type { Cookies } from '@sveltejs/kit';
import { parsePackFlash } from '../../backend/products/pack-flash';
import { ORDER_FLASH_COOKIE } from '../../core/products/pack-view';
import { takeFlashCookie } from '../auth/cookies';

/**
 * The flash a pack made for an order left, once, for the order page at `pathname`. The pack action
 * stores it the way every backend flash is stored, so it is decoded here.
 */
export const takeOrderFlash = (cookies: Cookies, pathname: string) =>
	parsePackFlash(takeFlashCookie(cookies, ORDER_FLASH_COOKIE, pathname));
