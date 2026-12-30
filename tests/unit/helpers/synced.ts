import type { CoreDb } from '../../../src/lib/core/db/types';
import { SYNCED } from '../../../src/lib/sync/tables';
import { clientOf } from './db';

/** Every row a device has a copy of. */
export function synced(db: CoreDb): Record<string, unknown[]> {
	return Object.fromEntries(
		SYNCED.map(({ name, key }) => [
			name,
			clientOf(db)
				.prepare(`select * from "${name}" order by ${key.map((k) => `"${k}"`).join(', ')}`)
				.all()
		])
	);
}
