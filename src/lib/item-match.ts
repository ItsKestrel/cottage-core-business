import { nameKey } from './name-key';

export type MatchOption = {
	id: string;
	label: string;
	group?: string;
	note?: string;
	/** The bare name when the label says more ("Egg yolk" for "Egg yolk · from Egg"). */
	name?: string;
};

const byLabel = (a: MatchOption, b: MatchOption) => a.label.localeCompare(b.label);

export function matchOptions(query: string, options: MatchOption[], limit = 8): MatchOption[] {
	const q = nameKey(query);
	if (!q) return [...options].sort(byLabel).slice(0, limit);
	const starts: MatchOption[] = [];
	const words: MatchOption[] = [];
	const inside: MatchOption[] = [];
	for (const o of options) {
		const label = nameKey(o.label);
		if (label.startsWith(q)) starts.push(o);
		else if (label.split(/[^\p{L}\p{N}]+/u).some((w) => w.startsWith(q))) words.push(o);
		else if (label.includes(q)) inside.push(o);
	}
	return [...starts.sort(byLabel), ...words.sort(byLabel), ...inside.sort(byLabel)].slice(0, limit);
}

export function resolveTyped(
	text: string,
	options: MatchOption[]
): { kind: 'pick'; id: string } | { kind: 'new'; name: string } | { kind: 'empty' } {
	const key = nameKey(text);
	if (!key) return { kind: 'empty' };
	const hit = options.find(
		(o) => nameKey(o.label) === key || (!!o.name && nameKey(o.name) === key)
	);
	if (hit) return { kind: 'pick', id: hit.id };
	return { kind: 'new', name: text.trim().replace(/\s+/g, ' ') };
}
