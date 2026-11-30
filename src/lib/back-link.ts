/** A same-site path to go back to, or null for anything else (absolute URLs, `//x`, `/\x`, schemes). */
export function safeBack(raw: string | null): string | null {
	if (!raw || raw[0] !== '/' || raw[1] === '/' || raw[1] === '\\') return null;
	if (/[\u0000-\u001f\\]/.test(raw)) return null;
	return raw;
}

/** `href` with `back=<encoded>` added, keeping the params it already has. */
export function withBack(href: string, back: string): string {
	return `${href}${href.includes('?') ? '&' : '?'}back=${encodeURIComponent(back)}`;
}
