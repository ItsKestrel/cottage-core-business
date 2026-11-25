import { describe, expect, it } from 'vitest';
import { gridKeyOf, gridMove, isGridCell, ownsEvent } from '../../src/lib/grid-keys';

const at = (over: Partial<Parameters<typeof gridMove>[0]> = {}) => ({
	row: 0,
	col: 2,
	rowCount: 3,
	rowEmpty: false,
	inOpenList: false,
	inTextArea: false,
	...over
});

describe('gridMove', () => {
	it('Enter moves to the same column of the next row', () => {
		expect(gridMove(at(), 'Enter')).toEqual({ kind: 'focus', row: 1, col: 2 });
	});
	it('Enter on the last row adds a row', () => {
		expect(gridMove(at({ row: 2 }), 'Enter')).toEqual({ kind: 'addRow' });
	});
	it('Enter in an open list does nothing', () => {
		expect(gridMove(at({ inOpenList: true }), 'Enter')).toEqual({ kind: 'none' });
	});
	it('Enter in a textarea does nothing', () => {
		expect(gridMove(at({ inTextArea: true }), 'Enter')).toEqual({ kind: 'none' });
	});
	it('Delete on an empty row removes it', () => {
		expect(gridMove(at({ row: 1, rowEmpty: true }), 'Delete')).toEqual({
			kind: 'removeRow',
			row: 1
		});
	});
	it('Delete on a non-empty row does nothing', () => {
		expect(gridMove(at({ row: 1 }), 'Delete')).toEqual({ kind: 'none' });
	});
	it('Delete with a single row does nothing', () => {
		expect(gridMove(at({ rowCount: 1, rowEmpty: true }), 'Delete')).toEqual({ kind: 'none' });
	});
});

describe('gridKeyOf', () => {
	it('returns Enter and Delete', () => {
		expect(gridKeyOf({ key: 'Enter' })).toBe('Enter');
		expect(gridKeyOf({ key: 'Delete' })).toBe('Delete');
	});
	it('ignores other keys and modified keys', () => {
		expect(gridKeyOf({ key: 'a' })).toBeNull();
		expect(gridKeyOf({ key: 'Enter', shiftKey: true })).toBeNull();
		expect(gridKeyOf({ key: 'Delete', ctrlKey: true })).toBeNull();
	});
	it('ignores keys while an IME is composing', () => {
		expect(gridKeyOf({ key: 'Enter', isComposing: true })).toBeNull();
		expect(gridKeyOf({ key: 'Delete', isComposing: true })).toBeNull();
	});
	it('ignores Safari IME keys reported as keyCode 229', () => {
		expect(gridKeyOf({ key: 'Enter', keyCode: 229 })).toBeNull();
		expect(gridKeyOf({ key: 'Delete', keyCode: 229 })).toBeNull();
		expect(gridKeyOf({ key: 'Enter', keyCode: 13 })).toBe('Enter');
	});
	it('skips Delete that a control already handled', () => {
		expect(gridKeyOf({ key: 'Delete', defaultPrevented: true })).toBeNull();
	});
	it('still returns a handled Enter, which gridMove treats as in an open list', () => {
		expect(gridKeyOf({ key: 'Enter', defaultPrevented: true })).toBe('Enter');
	});
});

describe('isGridCell', () => {
	it('accepts inputs and selects', () => {
		expect(isGridCell({ tagName: 'INPUT' })).toBe(true);
		expect(isGridCell({ tagName: 'SELECT' })).toBe(true);
	});
	it('never treats a button as a cell', () => {
		expect(isGridCell({ tagName: 'BUTTON' })).toBe(false);
		expect(isGridCell({ tagName: 'button' })).toBe(false);
	});
	it('skips disabled and hidden cells', () => {
		expect(isGridCell({ tagName: 'INPUT', disabled: true })).toBe(false);
		expect(isGridCell({ tagName: 'INPUT', hidden: true })).toBe(false);
	});
});

describe('ownsEvent', () => {
	const outer = { name: 'outer' };
	const inner = { name: 'inner' };
	const at = (nearest: unknown) => ({
		closest: (sel: string) => (sel === '[data-grid-keys]' ? nearest : null)
	});
	it('handles a target whose nearest gridKeys node is this one', () => {
		expect(ownsEvent(at(outer), outer)).toBe(true);
	});
	it('ignores a target inside another gridKeys node', () => {
		expect(ownsEvent(at(inner), outer)).toBe(false);
	});
	it('ignores a missing target or one outside any node', () => {
		expect(ownsEvent(null, outer)).toBe(false);
		expect(ownsEvent(at(null), outer)).toBe(false);
	});
});
