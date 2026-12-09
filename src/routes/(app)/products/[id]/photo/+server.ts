import { error } from '@sveltejs/kit';
import { getDb } from '../../../../../lib/server/db';
import { photoResponse } from '../../../../../lib/core/photos';
import { getProduct } from '../../../../../lib/core/products/products';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ params }) => {
	const p = getProduct(getDb(), params.id);
	if (!p?.photo) error(404, 'No photo');
	return photoResponse(p.photo);
};
