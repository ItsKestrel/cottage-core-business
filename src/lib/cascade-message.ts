/** How many kits and batches a purchase correction re-costed. */
export type CascadeResult = { kits: number; batches: number };

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "This changed costs for 1 prep kit and 2 batches", or null when nothing changed. */
export function cascadeMessage(r: CascadeResult | null | undefined): string | null {
	if (!r || r.kits + r.batches <= 0) return null;
	return `This changed costs for ${plural(r.kits, 'prep kit', 'prep kits')} and ${plural(r.batches, 'batch', 'batches')}`;
}
