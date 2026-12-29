import { keepAwake } from '../offline/wake-lock';
import type { Platform } from './types';

/** The web app's: what a browser offers, and cookies, so the server can draw what was chosen. */
export const platform: Platform = {
	keepAwake: () => keepAwake(),
	setPref(name, value) {
		try {
			document.cookie = `${name}=${value}; Path=/; Max-Age=31536000; SameSite=Lax`;
		} catch {
			// Cookies blocked: not remembered.
		}
	},
	hasPref: (name) => document.cookie.split('; ').some((c) => c.startsWith(`${name}=`)),
	scan: null,
	pickPhoto: null,
	saveFile: null,
	singleUser: false,
	lock: null
};
