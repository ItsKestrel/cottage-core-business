import { error } from '@sveltejs/kit';
import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import { parseBackupName } from '../../../../../../lib/backup-rules';
import { listBackups } from '../../../../../../lib/server/backup/list';
import type { RequestHandler } from './$types';

/** Streams one of this install's listed backups; any other name is a 404. */
export const GET: RequestHandler = ({ params }) => {
	const name = params.name;
	if (!parseBackupName(name)) error(404, 'No such backup');
	const found = listBackups({ allInstalls: false }).find((b) => b.name === name);
	if (!found) error(404, 'No such backup');
	const body = Readable.toWeb(createReadStream(found.path)) as ReadableStream<Uint8Array>;
	return new Response(body, {
		headers: {
			'Content-Type': 'application/zip',
			'Content-Length': String(found.bytes),
			'Content-Disposition': `attachment; filename="${found.name}"`,
			'Cache-Control': 'no-store',
			'X-Content-Type-Options': 'nosniff'
		}
	});
};
