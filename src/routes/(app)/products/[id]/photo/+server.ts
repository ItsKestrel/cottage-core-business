import { error } from '@sveltejs/kit';
import { getDb } from '../../../../../lib/server/db';
import { photoResponse } from '../../../../../lib/core/photos';
import { getProduct } from '../../../../../lib/core/products/products';
import type { RequestHandler } from './$types';
import { serverFiles } from '../../../../../lib/server/files';

export const GET: RequestHandler = async ({ params }) => {
	const p = await getProduct(getDb(), params.id);
	if (!p?.photo) error(404, 'No photo');
	return await photoResponse(serverFiles(), p.photo);
};
