import type { User } from '../core/users';
import type { SessionInfo } from './auth/session';

// What the server hook works out for each request. Beside src/app.d.ts because only the server has it.
declare global {
	namespace App {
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
	}
}

export {};
