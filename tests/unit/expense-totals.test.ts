import { receiptCheck } from '../../src/routes/(app)/expenses/new/lines';

describe('receiptCheck', () => {
	it('names both amounts when they differ', () => {
		expect(receiptCheck(8490, '86.40', 'USD')).toEqual({
			match: false,
			text: 'Items come to $84.90. The receipt says $86.40.'
		});
	});
	it('matches when the amount is blank, unparsable or equal', () => {
		expect(receiptCheck(8640, '', 'USD')).toEqual({ match: true });
		expect(receiptCheck(8640, '  ', 'USD')).toEqual({ match: true });
		expect(receiptCheck(8640, 'abc', 'USD')).toEqual({ match: true });
		expect(receiptCheck(8640, '86.4', 'USD')).toEqual({ match: true });
	});
});
