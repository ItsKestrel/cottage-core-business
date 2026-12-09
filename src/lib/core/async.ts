// Array helpers for async callbacks. They run one call at a time, in order, so database work keeps
// the order the synchronous version had and never overlaps on one handle.

export async function mapSeq<T, U>(
	list: readonly T[],
	fn: (item: T, index: number) => Promise<U>
): Promise<U[]> {
	const out: U[] = [];
	for (let i = 0; i < list.length; i++) out.push(await fn(list[i], i));
	return out;
}

export async function flatMapSeq<T, U>(
	list: readonly T[],
	fn: (item: T, index: number) => Promise<U | readonly U[]>
): Promise<U[]> {
	return (await mapSeq(list, fn)).flat() as U[];
}

export async function filterSeq<T>(
	list: readonly T[],
	fn: (item: T, index: number) => Promise<boolean>
): Promise<T[]> {
	const out: T[] = [];
	for (let i = 0; i < list.length; i++) if (await fn(list[i], i)) out.push(list[i]);
	return out;
}

export async function someSeq<T>(
	list: readonly T[],
	fn: (item: T, index: number) => Promise<boolean>
): Promise<boolean> {
	for (let i = 0; i < list.length; i++) if (await fn(list[i], i)) return true;
	return false;
}
