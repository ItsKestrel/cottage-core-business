import { describe, expect, it } from 'vitest';
import { gridMove } from '../../src/lib/grid-keys';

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
