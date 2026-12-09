import type { PackFlash } from '../../core/products/pack-view';

/** A pack's flash as stored by `runPack`, cleaned up for the page. Null when it isn't ours. */
export function parsePackFlash(raw: string | undefined): PackFlash | null {
	if (raw === undefined) return null;
	try {
		const v: unknown = JSON.parse(raw);
		if (!v || typeof v !== 'object') return null;
		const { message, warnings } = v as Record<string, unknown>;
		if (typeof message !== 'string') return null;
		return {
			message: message.slice(0, 200),
			warnings: Array.isArray(warnings)
				? warnings.filter((w): w is string => typeof w === 'string').slice(0, 10)
				: []
		};
	} catch {
		return null;
	}
}
