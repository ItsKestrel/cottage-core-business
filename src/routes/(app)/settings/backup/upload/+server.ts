import { receiveChunk } from '../../../../../lib/server/backup/upload';
import type { RequestHandler } from './$types';

/** One chunk of a backup zip, as a raw body: ?id=&index=&total=. */
export const POST: RequestHandler = ({ request, url }) => receiveChunk(request, url);
