import { readFileSync } from 'node:fs';
import { APP_NAME, APP_VERSION, SOURCE_URL } from '../../src/lib/app-info';

describe('app info', () => {
	it('names the app, its version and where its source lives', () => {
		const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };
		expect(APP_VERSION).toBe(pkg.version);
		expect(SOURCE_URL).toBe('https://github.com/itskestrel/cottage-core-business');
		expect(APP_NAME).toBe('Cottage Core Business');
	});
});
