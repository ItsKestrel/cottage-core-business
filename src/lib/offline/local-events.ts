import type { TodayEvent } from '../event-pick';
import type { TaxSetup } from '../sale-math';
import type { QueueEntry } from './queue';

/**
 * Events started on this device that the server may not have yet: the pending `event` ops dated
 * `today`. They sell at the business tax rate, as the server's copy will.
 */
export function localEvents(
	entries: QueueEntry[],
	defaultTax: TaxSetup,
	today: string
): TodayEvent[] {
	return entries.flatMap((e) =>
		e.state === 'pending' && e.op.kind === 'event' && e.op.date === today
			? [{ id: e.op.id, name: e.op.name, tax: defaultTax, menu: [] }]
			: []
	);
}
