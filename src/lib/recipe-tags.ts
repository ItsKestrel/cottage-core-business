/** A warning's short form for the tag after a recipe row's name, as in the recipe card mockup. */
export function shortWarningTag(
	w: { kind: 'conversion' | 'short'; message: string },
	itemName: string
): string {
	const prefix = `${itemName}: `;
	const own = w.message.startsWith(prefix) ? w.message.slice(prefix.length) : w.message;
	if (w.kind === 'conversion') {
		const at = own.indexOf(' to use ');
		return at > 0 ? own.slice(0, at) : own;
	}
	const short = /^Short on .+: need .+, have (.+)$/.exec(w.message);
	return short ? `Short: have ${short[1]}` : own;
}
