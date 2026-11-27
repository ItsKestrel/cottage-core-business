/** Make pages, which have their own auto-lock (the baking area). Everything else is the app area. */
export function isBakingPath(path: string): boolean {
	return path === '/make' || path.startsWith('/make/');
}
