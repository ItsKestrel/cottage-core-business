/** The baking view, which has its own auto-lock. Everything else is the app area. */
export function isBakingPath(path: string): boolean {
	return path === '/bake' || path.startsWith('/bake/');
}
