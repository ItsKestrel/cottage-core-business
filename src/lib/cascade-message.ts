/** How many make sessions, packs, sales and picked-up orders a purchase correction re-costed. */
export type CascadeResult = { sessions: number; packs: number; sales: number; orders: number };

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "This changed costs for 1 make session and 2 packs", listing only what changed; null when nothing did. */
export function cascadeMessage(r: CascadeResult | null | undefined): string | null {
	if (!r) return null;
	const parts = [
		r.sessions > 0 ? plural(r.sessions, 'make session', 'make sessions') : null,
		r.packs > 0 ? plural(r.packs, 'pack', 'packs') : null,
		r.sales > 0 ? plural(r.sales, 'sale', 'sales') : null,
		r.orders > 0 ? plural(r.orders, 'order', 'orders') : null
	].filter((p): p is string => p !== null);
	if (parts.length === 0) return null;
	const text =
		parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
	return `This changed costs for ${text}`;
}
