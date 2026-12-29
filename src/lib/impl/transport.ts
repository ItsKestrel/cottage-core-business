import type { Transport } from './types';

/** The web app's: everything is on the server the page came from. */
export const transport: Transport = {
	request: (path, init, via) => (via ?? fetch)(path, init),
	image: (path) => ({ src: path, release() {} })
};
