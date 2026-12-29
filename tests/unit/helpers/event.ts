import { AREAS } from '../../../src/lib/areas';
import { decodeFlash, encodeFlash } from '../../../src/lib/backend/flash';
import type { BackendEvent, Flash, Host } from '../../../src/lib/backend/types';
import type { CoreDb } from '../../../src/lib/core/db/types';
import type { Files } from '../../../src/lib/core/files';
import type { User } from '../../../src/lib/core/users';
import { serverHost } from '../../../src/lib/backend/server/host';
import { memoryFiles } from './memory-files';

/**
 * Flashes kept in memory, stored as the server stores them. Share one between an action's event
 * and a load's event to see a note pass from one page to the next; `all` holds what is stored.
 */
export function memoryFlash() {
	const all = new Map<string, string>();
	return {
		all,
		/** The flash as the page at `url` sees it. */
		at(url: URL): Flash {
			return {
				set: (name, value, path) => void all.set(name, encodeFlash(value, path)),
				take(name) {
					const raw = all.get(name);
					if (raw === undefined) return undefined;
					const flash = decodeFlash(raw, url.pathname);
					if (flash === 'elsewhere') return undefined;
					all.delete(name);
					return flash?.value;
				}
			};
		}
	};
}
export type MemoryFlash = ReturnType<typeof memoryFlash>;

/** Quinn, with every area. */
export const QUINN: User = {
	id: 'quinn',
	username: 'quinn',
	displayName: 'Quinn',
	areas: [...AREAS],
	hasPin: true,
	disabled: false
};

type Options = {
	db: CoreDb;
	/** Path and search, e.g. `/orders/o1?tab=items`, or a full URL. */
	url: string;
	params?: Record<string, string>;
	user?: User | null;
	routeId?: string;
	isDataRequest?: boolean;
	files?: Files;
	/** Shared flashes; a fresh store by default. */
	flash?: MemoryFlash;
	selling?: boolean;
	/** Backup and device facts; by default there are no backups to warn about and no devices. */
	host?: Host;
	/** Preferences the device remembers, by name (e.g. the recipe editor's view). */
	devicePrefs?: Record<string, string>;
};

/** The web server's host over a test database (reads the backup state from DATA_DIR). */
export const testHost = (db: CoreDb): Host => serverHost(db as never);

/** A backend event for calling a page.backend.ts load or action straight from a test. */
export function testEvent(o: Options): BackendEvent;
export function testEvent(
	o: Options & { formData: FormData | Record<string, string> }
): BackendEvent & { formData: FormData };
export function testEvent(
	o: Options & { formData?: FormData | Record<string, string> }
): BackendEvent & { formData?: FormData } {
	let selling = o.selling ?? false;
	const url = new URL(o.url, 'http://localhost');
	const e: BackendEvent = {
		db: o.db,
		files: o.files ?? memoryFiles(),
		url,
		params: o.params ?? {},
		routeId: o.routeId ?? '',
		user: o.user === undefined ? QUINN : o.user,
		isDataRequest: o.isDataRequest ?? false,
		flash: (o.flash ?? memoryFlash()).at(url),
		host: o.host ?? {
			backupWarnings: () => [],
			backupStatus: () => null,
			singleUser: false,
			signedInDevices: () => 0,
			devicePref: (name) => o.devicePrefs?.[name],
			checkPin: () => Promise.resolve('wrong'),
			pinTriesLeft: () => 0
		},
		selling: {
			get active() {
				return selling;
			},
			async enter() {
				selling = true;
			}
		}
	};
	if (o.formData === undefined) return e;
	let formData = o.formData;
	if (!(formData instanceof FormData)) {
		const fd = new FormData();
		for (const [k, v] of Object.entries(formData)) fd.set(k, v);
		formData = fd;
	}
	return { ...e, formData };
}
