import { AREAS } from '../../../src/lib/areas';
import type { BackendEvent, Flash } from '../../../src/lib/backend/types';
import type { CoreDb } from '../../../src/lib/core/db/types';
import type { Files } from '../../../src/lib/core/files';
import type { User } from '../../../src/lib/core/users';
import { memoryFiles } from './memory-files';

/** A flash kept in memory: what a test's action sets, the next load can take. */
export function memoryFlash(): Flash & { all: Map<string, { value: string; path: string }> } {
	const all = new Map<string, { value: string; path: string }>();
	return {
		all,
		set: (name, value, path) => void all.set(name, { value, path }),
		take(name) {
			const v = all.get(name);
			all.delete(name);
			return v?.value;
		}
	};
}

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
	flash?: Flash;
	selling?: boolean;
};

/** A backend event for calling a page.backend.ts load or action straight from a test. */
export function testEvent(o: Options): BackendEvent;
export function testEvent(
	o: Options & { formData: FormData | Record<string, string> }
): BackendEvent & { formData: FormData };
export function testEvent(
	o: Options & { formData?: FormData | Record<string, string> }
): BackendEvent & { formData?: FormData } {
	let selling = o.selling ?? false;
	const e: BackendEvent = {
		db: o.db,
		files: o.files ?? memoryFiles(),
		url: new URL(o.url, 'http://localhost'),
		params: o.params ?? {},
		routeId: o.routeId ?? '',
		user: o.user === undefined ? QUINN : o.user,
		isDataRequest: o.isDataRequest ?? false,
		flash: o.flash ?? memoryFlash(),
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
