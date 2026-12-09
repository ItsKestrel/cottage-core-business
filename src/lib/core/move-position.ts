/** Swaps position with the neighbouring live row in the given direction. */
export async function movePosition<
	T extends { id: string; position: number; archivedAt: number | null }
>(
	rows: T[],
	id: string,
	dir: -1 | 1,
	write: (rowId: string, position: number) => Promise<unknown>
): Promise<void> {
	const live = rows.filter((r) => r.archivedAt === null);
	const i = live.findIndex((r) => r.id === id);
	const j = i + dir;
	if (i < 0 || j < 0 || j >= live.length) return;
	await write(live[i].id, live[j].position);
	await write(live[j].id, live[i].position);
}
