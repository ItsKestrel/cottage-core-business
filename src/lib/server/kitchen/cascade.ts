import type { AppDb } from '../db';
import type { CascadeResult } from '../../cascade-message';

export type { CascadeResult } from '../../cascade-message';

/**
 * Re-derives the costs fixed on live make sessions and packs dated on or after `from` that used
 * these items. A stub until Task 13: it changes nothing and reports zeros.
 */
export function cascadeCosts(_db: AppDb, _itemIds: string[], _from: number): CascadeResult {
	return { sessions: 0, packs: 0 };
}
