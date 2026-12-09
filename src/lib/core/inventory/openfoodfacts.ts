const MAX_NAME = 80;

/**
 * Asks Open Food Facts for a product name. Only the barcode goes out: no cookies,
 * no auth, one fixed User-Agent. Any failure gives null, never an exception.
 */
export async function lookupBarcodeName(
	code: string,
	opts: { fetch: typeof fetch; timeoutMs?: number }
): Promise<string | null> {
	try {
		const url = `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=product_name,brands`;
		const res = await opts.fetch(url, {
			method: 'GET',
			headers: {
				'User-Agent':
					'CottageCoreBusiness/1.0.0 (self-hosted; +https://github.com/itskestrel/cottage-core-business)'
			},
			signal: AbortSignal.timeout(opts.timeoutMs ?? 3000)
		});
		if (res.status !== 200) return null;
		const body = (await res.json()) as {
			status?: unknown;
			product?: { product_name?: unknown; brands?: unknown };
		};
		if (body?.status !== 1) return null;
		const name =
			typeof body.product?.product_name === 'string' ? body.product.product_name.trim() : '';
		if (!name) return null;
		const brands = typeof body.product?.brands === 'string' ? body.product.brands : '';
		const brand = brands.split(',')[0].trim();
		return `${brand} ${name}`.trim().slice(0, MAX_NAME);
	} catch {
		return null;
	}
}
