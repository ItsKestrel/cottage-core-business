export function nameKey(name: string): string {
	return name.trim().replace(/\s+/g, ' ').toLowerCase();
}
