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
		// interface Locals: see lib/server/locals.d.ts
		// interface PageData {}
		// interface PageState {}
		// interface Platform {}
	}
}

export {};
