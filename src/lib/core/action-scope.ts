import { newId as randomId } from '../new-id';

/** Ids by label (`order`) or label and key (`customer:robin`), in the order they were made. */
export type MadeIds = Record<string, string[]>;

/**
 * One action's ids and time. An action first done on another device is performed again here with
 * the ids and time it had there, so later actions that name its records still find them.
 */
export type ActionScope = {
	readonly now: number;
	/** Performing an action again: work already finished is recorded even when stock is short. */
	readonly replay: boolean;
	/** The ids to use. A label with none left gets fresh ones. */
	readonly given: MadeIds;
	/** Every id made so far. */
	readonly made: MadeIds;
	/** Ids given for a new record that is already here, under an id of its own. */
	readonly reused: { from: string; to: string }[];
	/** Made items it took more of than there was. */
	readonly short: { itemId: string; name: string; byText: string }[];
};

// One variable is enough: actions run one at a time, under runExclusive.
let current: ActionScope | null = null;

export const newScope = (o: { now: number; replay?: boolean; given?: MadeIds }): ActionScope => ({
	now: o.now,
	replay: o.replay ?? false,
	given: o.given ?? {},
	made: {},
	reused: [],
	short: []
});

export const currentScope = (): ActionScope | null => current;

/** Runs an action in its scope. The caller holds runExclusive. */
export async function runInScope<T>(scope: ActionScope, fn: () => Promise<T>): Promise<T> {
	if (current) throw new Error('An action is already running');
	current = scope;
	try {
		return await fn();
	} finally {
		current = null;
	}
}

/** Whether finished work is being recorded here again, so it can't be refused for lack of stock. */
export const replaying = (): boolean => current?.replay ?? false;

/** The time of the action that is running, or the time now. */
export const clock = (): number => current?.now ?? Date.now();

/**
 * An id for a new record. `label` names the kind of record and is used at one place only, so an id
 * finds its record again even when the action makes more or fewer of the others. `key` tells apart
 * records of one kind that may already be here or not: a name, or a place in a list.
 */
export function newId(label: string, key?: string): string {
	if (!current) return randomId();
	const slot = key === undefined ? label : `${label}:${key}`;
	const made = (current.made[slot] ??= []);
	const id = current.given[slot]?.[made.length] ?? randomId();
	made.push(id);
	return id;
}

/** Instead of newId, when the record is already here: notes which id it stands in for. */
export function reuseId(label: string, key: string, existingId: string): void {
	const from = current?.given[`${label}:${key}`]?.[0];
	if (from && from !== existingId && !current?.reused.some((r) => r.from === from))
		current?.reused.push({ from, to: existingId });
}
