/**
 * The session, password and server-backup screens that still load and save on the server, as
 * their +page.server.ts and +layout.server.ts files below src/routes.
 */
export const SERVER_ONLY = [
	'+layout.server.ts',
	'(app)/settings/backup/+page.server.ts',
	'(app)/settings/devices/+page.server.ts',
	'(app)/settings/users/+page.server.ts',
	'account/password/+page.server.ts',
	'account/pin/+page.server.ts',
	'lock/+page.server.ts',
	'login/+page.server.ts',
	'logout/+page.server.ts',
	'no-access/+page.server.ts',
	'sell/exit/+page.server.ts',
	'setup/+page.server.ts',
	'setup/restore/+page.server.ts',
	'unlock/+page.server.ts'
];

/** The URL path of each server-only page: route groups dropped, the root layout left out. */
export const serverOnlyPaths = (): string[] =>
	SERVER_ONLY.filter((file) => file.endsWith('/+page.server.ts')).map(
		(file) =>
			'/' +
			file
				.replace(/\/\+page\.server\.ts$/, '')
				.split('/')
				.filter((part) => !/^\(.*\)$/.test(part))
				.join('/')
	);
