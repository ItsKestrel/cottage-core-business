import type { SessionInfo } from './lib/server/auth/session';
import type { User } from './lib/core/users';

// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
	/** package.json's version, set by Vite's define. */
	const __APP_VERSION__: string;
	namespace App {
		interface Error {
			message: string;
			/** A second line under the message. */
			detail?: string;
			/** The page's way out, shown as an arrow link with this label. */
			back?: { href: string; label: string };
		}
		interface Locals {
			user: User | null;
			session: SessionInfo | null;
			/**
			 * Set by the hook on /api/load and /api/action when the page they act for may not be
			 * opened: the redirect or refusal the endpoint answers with instead of running it.
			 */
			backendRefusal?:
				| { type: 'redirect'; status: number; location: string }
				| { type: 'error'; status: number; error: Error };
		}
		// interface PageData {}
		// interface PageState {}
		// interface Platform {}
	}
}

export {};
