/** How many make sessions and packs a purchase correction re-costed. */
export type CascadeResult = { sessions: number; packs: number };

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "This changed costs for 1 make session and 2 packs", or null when nothing changed. */
export function cascadeMessage(r: CascadeResult | null | undefined): string | null {
	if (!r || r.sessions + r.packs <= 0) return null;
	return `This changed costs for ${plural(r.sessions, 'make session', 'make sessions')} and ${plural(r.packs, 'pack', 'packs')}`;
}
