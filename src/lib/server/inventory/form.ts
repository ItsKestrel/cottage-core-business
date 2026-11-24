/** Form-parsing helpers shared by the inventory routes. */
export const str = (data: FormData, key: string) => {
	const v = data.get(key);
	return typeof v === 'string' ? v.trim() : '';
};
/** Blank is null; anything unparsable is NaN so validation rejects it. */
export const num = (s: string) => (s === '' ? null : Number(s));
