// What the screens need from the build they are in. The files beside this one are the web app's
// versions; another build of the same screens can put its own in their place.

import type { BarcodeFormat } from '../barcodes';

/** An image the screens can show. */
export type ImageSource = {
	src: string;
	/** Called once the image is no longer shown. */
	release(): void;
};

/** Reaches the app's data. */
export type Transport = {
	/**
	 * Asks the app for `path`, which always starts with `/`. `via` is a page load's own fetch, when
	 * there is one.
	 */
	request(path: string, init?: RequestInit, via?: typeof fetch): Promise<Response>;
	/** A stored image, by the path it is served at. */
	image(path: string): ImageSource | Promise<ImageSource>;
};

/** What the device itself can do. Where a member is null, the screens use the browser's own way. */
export type Platform = {
	/** Keeps the screen on until the returned function is called. */
	keepAwake(): () => void;
	/** Remembers a small choice on this device. */
	setPref(name: string, value: string): void;
	hasPref(name: string): boolean;
	/**
	 * The device's own barcode scanner; null uses the camera panel. Calls `oncode` for each code
	 * read, until it answers false. Settles when scanning is over.
	 */
	scan:
		((oncode: (raw: string, format: BarcodeFormat | undefined) => boolean) => Promise<void>) | null;
	/** The device's own photo picker, null when nothing was chosen; null uses the file field. */
	pickPhoto: (() => Promise<File | null>) | null;
	/** Saves or shares the file the app has at `path`; null uses an ordinary download link. */
	saveFile: ((path: string) => Promise<void>) | null;
	/** One person uses this device: no accounts, signing out or signed-in devices. */
	singleUser: boolean;
	/** Locks this device; null posts to the server's lock page. */
	lock: ((returnTo: string | null) => void) | null;
};
