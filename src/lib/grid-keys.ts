import { tick } from 'svelte';

export type GridKey = 'Enter' | 'Delete';
export type GridMove =
	| { kind: 'focus'; row: number; col: number }
	| { kind: 'addRow' }
	| { kind: 'removeRow'; row: number }
	| { kind: 'none' };

export function gridMove(
	at: {
		row: number;
		col: number;
		rowCount: number;
		rowEmpty: boolean;
		inOpenList: boolean;
		inTextArea: boolean;
	},
	key: GridKey
): GridMove {
	if (key === 'Enter') {
		if (at.inOpenList || at.inTextArea) return { kind: 'none' };
		if (at.row >= at.rowCount - 1) return { kind: 'addRow' };
		return { kind: 'focus', row: at.row + 1, col: at.col };
	}
	if (at.rowEmpty && at.rowCount > 1) return { kind: 'removeRow', row: at.row };
	return { kind: 'none' };
}

type Opts = { onAddRow: () => void; onRemoveRow: (row: number) => void };

const TEXT_TYPES = new Set(['text', 'search', 'email', 'url', 'tel', 'number', 'password']);

function rowsOf(node: HTMLElement): HTMLElement[] {
	return [...node.querySelectorAll<HTMLElement>('[data-grid-row]')];
}

/**
 * Which grid key, if any, a keydown should be handled as. Pure, so it can be unit tested.
 * - Modified keys and IME composition (isComposing, or keyCode 229 in Safari; e.g. Enter
 *   confirming a Japanese word) are left alone.
 * - Delete that a control already handled (defaultPrevented) is left alone. Enter is still
 *   returned, because gridMove treats a handled Enter as "inside an open list" and does nothing.
 */
export function gridKeyOf(event: {
	key: string;
	shiftKey?: boolean;
	ctrlKey?: boolean;
	altKey?: boolean;
	metaKey?: boolean;
	isComposing?: boolean;
	keyCode?: number;
	defaultPrevented?: boolean;
}): GridKey | null {
	// keyCode 229: Safari reports IME keys this way without isComposing.
	if (event.isComposing || event.keyCode === 229) return null;
	if (event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return null;
	if (event.key === 'Enter') return 'Enter';
	if (event.key === 'Delete' && !event.defaultPrevented) return 'Delete';
	return null;
}

/**
 * Contract: mark only value cells (text inputs, selects, comboboxes) with data-grid-cell.
 * Do not mark buttons (remove, add) as cells: Enter on a button must press it, not move
 * rows. Buttons are skipped here even if marked, so they never become a grid target.
 */
export function isGridCell(el: {
	tagName: string;
	disabled?: boolean;
	hidden?: boolean | string;
}): boolean {
	return el.tagName.toUpperCase() !== 'BUTTON' && !el.disabled && !el.hidden;
}

function cellsOf(row: HTMLElement): HTMLElement[] {
	return [...row.querySelectorAll<HTMLElement>('[data-grid-cell]')].filter((c) =>
		isGridCell(c as HTMLInputElement)
	);
}

function focusCell(row: HTMLElement | undefined, col: number) {
	if (!row) return;
	const cells = cellsOf(row);
	if (!cells.length) return;
	cells[Math.min(col, cells.length - 1)].focus();
}

function isRowEmpty(row: HTMLElement): boolean {
	const inputs = [...row.querySelectorAll<HTMLInputElement>('input')].filter((i) =>
		TEXT_TYPES.has(i.type)
	);
	return inputs.length > 0 && inputs.every((i) => i.value.trim() === '');
}

export function gridKeys(node: HTMLElement, opts: Opts) {
	let current = opts;

	function onKeydown(event: KeyboardEvent) {
		const key = gridKeyOf(event);
		if (!key) return;
		const target = event.target as HTMLElement | null;
		const rowEl = target?.closest<HTMLElement>('[data-grid-row]');
		if (!target || !rowEl || !node.contains(rowEl)) return;
		if (target.tagName === 'BUTTON') return;
		const rows = rowsOf(node);
		const row = rows.indexOf(rowEl);
		const cell = target.closest<HTMLElement>('[data-grid-cell]');
		const col = cell ? cellsOf(rowEl).indexOf(cell) : -1;
		if (row < 0 || col < 0) return;

		const move = gridMove(
			{
				row,
				col,
				rowCount: rows.length,
				rowEmpty: isRowEmpty(rowEl),
				inOpenList: target.getAttribute('aria-expanded') === 'true' || event.defaultPrevented,
				inTextArea: target instanceof HTMLTextAreaElement
			},
			key
		);
		if (move.kind === 'none') return;
		event.preventDefault();

		if (move.kind === 'focus') {
			focusCell(rows[move.row], move.col);
		} else if (move.kind === 'addRow') {
			current.onAddRow();
			void tick().then(() => {
				const all = rowsOf(node);
				focusCell(all[all.length - 1], 0);
			});
		} else {
			current.onRemoveRow(move.row);
			void tick().then(() => {
				const all = rowsOf(node);
				focusCell(all[move.row > 0 ? move.row - 1 : 0], col);
			});
		}
	}

	node.addEventListener('keydown', onKeydown);
	return {
		update(next: Opts) {
			current = next;
		},
		destroy() {
			node.removeEventListener('keydown', onKeydown);
		}
	};
}
