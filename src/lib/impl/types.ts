// What the screens need from the build they are in. The files beside this one are the web app's
// versions; another build of the same screens can put its own in their place.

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
