// The test build's device: its answers are set by the test, on `window.device`.
import type { BarcodeFormat } from '../barcodes';
import { transport } from './transport';
import type { Platform } from './types';

type Device = {
	photo?: File;
	codes?: [string, BarcodeFormat][];
	/** Fails the next scan, photo or save. */
	broken?: boolean;
	/** How many codes the last scan asked for before it was told to stop. */
	read?: number;
	saved?: { path: string; name: string; text: string };
};
const device = () => ((window as unknown as { device?: Device }).device ??= {});
const use = () => {
	if (device().broken) throw new Error('Broken');
	return device();
};

export const platform: Platform = {
	keepAwake: () => () => {},
	setPref: (name, value) => localStorage.setItem(name, value),
	hasPref: (name) => localStorage.getItem(name) !== null,
	async scan(oncode) {
		const d = use();
		d.read = 0;
		for (const [raw, format] of d.codes ?? []) {
			d.read++;
			if (!oncode(raw, format)) return;
		}
	},
	pickPhoto: async () => use().photo ?? null,
	async saveFile(path) {
		const d = use();
		const res = await transport.request(path);
		const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1];
		d.saved = { path, name: name ?? '', text: await res.text() };
	},
	singleUser: true,
	lock: () => location.assign('/unlock')
};
