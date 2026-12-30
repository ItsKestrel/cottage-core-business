import { pageModules } from '../../src/lib/backend/registry';
import { ruleKey, RULES } from '../../src/lib/sync/rules';

it('every action has a rule and every rule an action', () => {
	const actions = Object.entries(pageModules).flatMap(([routeId, m]) =>
		Object.keys(m.actions ?? {}).map((a) => ruleKey(routeId, a))
	);
	expect(Object.keys(RULES).sort()).toEqual(actions.sort());
});

it('reads the record an edit changes from its page and form', () => {
	const rule = RULES['/(app)/orders/[id]?/batches'];
	if (rule.class !== 'edits') throw new Error(rule.class);
	expect(rule.record({ params: { id: 'o1' }, fields: [['recipeId', 'r1']] })).toEqual({
		kind: 'order-batches',
		id: 'o1/r1'
	});
});
