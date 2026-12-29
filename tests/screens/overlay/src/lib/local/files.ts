import { assertFileName, type Files } from '../core/files';

const kept = new Map<string, Uint8Array>();
const key = (area: string, name: string) => {
	assertFileName(name);
	return `${area}/${name}`;
};

/** Photos and receipts, in the page's memory. */
export const files: Files = {
	read: async (area, name) => kept.get(key(area, name)) ?? null,
	write: async (area, name, bytes) => void kept.set(key(area, name), bytes),
	remove: async (area, name) => void kept.delete(key(area, name)),
	list: async (area) =>
		[...kept.keys()].filter((k) => k.startsWith(`${area}/`)).map((k) => k.slice(area.length + 1))
};
