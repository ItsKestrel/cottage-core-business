import { errorsByKey } from '../../src/routes/(app)/recipes/RecipeEditor.svelte';

describe('recipe editor errorsByKey', () => {
	it('puts an error after a skipped blank line on its own line', () => {
		// The server drops the blank line 1 but keys errors by the index that was sent.
		const out = errorsByKey(
			{ 'lines.2.amount': 'Amount must be greater than 0', name: 'Enter a name' },
			'lines',
			['a', 'blank', 'c']
		);
		expect(out).toEqual({ c: { amount: 'Amount must be greater than 0' } });
	});

	it('maps container errors by prefix and ignores unknown indexes', () => {
		const out = errorsByKey(
			{ 'containers.1.name': 'Name each container', 'containers.5.name': 'x', 'lines.0.item': 'y' },
			'containers',
			['k1', 'k2']
		);
		expect(out).toEqual({ k2: { name: 'Name each container' } });
	});
});
