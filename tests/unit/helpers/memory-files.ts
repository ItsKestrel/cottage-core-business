import { assertFileName, type Files } from '../../../src/lib/core/files';

export function memoryFiles(): Files {
	const store = new Map<string, Uint8Array>();
	const key = (area: string, name: string) => `${area}/${name}`;
	return {
		async read(area, name) {
			assertFileName(name);
			return store.get(key(area, name)) ?? null;
		},
		async write(area, name, bytes) {
			assertFileName(name);
			store.set(key(area, name), bytes);
		},
		async remove(area, name) {
			assertFileName(name);
			store.delete(key(area, name));
		},
		async list(area) {
			return [...store.keys()]
				.filter((k) => k.startsWith(`${area}/`))
				.map((k) => k.slice(area.length + 1));
		}
	};
}
