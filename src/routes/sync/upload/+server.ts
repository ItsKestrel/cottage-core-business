import { runExclusive } from '../../../lib/core/db/lock';
import { getDb } from '../../../lib/server/db';
import {
	answerJson,
	badRequest,
	deviceRequest,
	headersOf,
	syncEndpoint
} from '../../../lib/server/sync/http';
import { MAX_UPLOAD_BYTES, saveUpload } from '../../../lib/server/sync/uploads';
import { isFieldName, isId } from '../../../lib/sync/parse';
import type { RequestHandler } from './$types';

/** A file of an action that is about to be sent: `?action=<its id>&field=<form field>`. */
export const POST: RequestHandler = syncEndpoint(async (event) => {
	const { request, url } = event;
	const { device } = await runExclusive(() => deviceRequest(getDb(), event, headersOf(event)));
	const action = url.searchParams.get('action');
	const field = url.searchParams.get('field');
	if (!isId(action) || !isFieldName(field)) throw badRequest();
	const tooLarge = badRequest('A file must be 10 MB or less');
	if (Number(request.headers.get('content-length') ?? 0) > MAX_UPLOAD_BYTES) throw tooLarge;
	const bytes = new Uint8Array(await request.arrayBuffer());
	if (bytes.length > MAX_UPLOAD_BYTES) throw tooLarge;
	saveUpload(device.id, action, field, bytes);
	return answerJson({});
});
