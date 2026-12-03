export type ItemTab = 'overview' | 'packages' | 'history' | 'lots';

/** The tab to show: bought items open on Overview, made items on Lots. */
export function itemTab(made: boolean, raw: string | null): ItemTab {
	if (made) return raw === 'history' ? 'history' : 'lots';
	return raw === 'packages' || raw === 'history' ? raw : 'overview';
}

export function itemTabs(made: boolean): { id: ItemTab; label: string }[] {
	return made
		? [
				{ id: 'lots', label: 'Lots' },
				{ id: 'history', label: 'History' }
			]
		: [
				{ id: 'overview', label: 'Overview' },
				{ id: 'packages', label: 'Packages' },
				{ id: 'history', label: 'History' }
			];
}

export function itemTabHref(id: string, tab: ItemTab, made: boolean): string {
	const base = `/inventory/${id}`;
	return tab === (made ? 'lots' : 'overview') ? base : `${base}?tab=${tab}`;
}

export type ItemSheet = 'stock' | 'cost' | 'package' | 'lot';

const SHEETS: readonly string[] = ['stock', 'cost', 'package', 'lot'];

export function asItemSheet(raw: string | null): ItemSheet | null {
	return raw !== null && SHEETS.includes(raw) ? (raw as ItemSheet) : null;
}

export const SHEET_ACTION: Record<Exclude<ItemSheet, 'lot'>, string> = {
	stock: 'opening',
	cost: 'setCost',
	package: 'addPackage'
};

export const LOT_ACTIONS = ['moveLot', 'countLot', 'toss', 'giveAway', 'returnLot'] as const;

function fromAction(
	form: unknown,
	action: string,
	key: 'fields' | 'values'
): Record<string, string> {
	if (!form || typeof form !== 'object') return {};
	const f = form as Record<string, unknown>;
	return f.action === action && f[key] && typeof f[key] === 'object'
		? (f[key] as Record<string, string>)
		: {};
}
/** A failed post's field errors, only for the action that made them. */
export const actionErrors = (form: unknown, action: string) => fromAction(form, action, 'fields');
/** What a failed post typed, only for its own action, so its form shows it again. */
export const actionValues = (form: unknown, action: string) => fromAction(form, action, 'values');
