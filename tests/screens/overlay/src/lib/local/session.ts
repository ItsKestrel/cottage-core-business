let selling = false;

/** Selling mode, until the page is loaded again. */
export const session = {
	get active() {
		return selling;
	},
	async enter() {
		selling = true;
	}
};
