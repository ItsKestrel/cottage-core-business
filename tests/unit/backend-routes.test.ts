import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

const routes = resolve(process.cwd(), 'src/routes');

/** Page routes that load and save through the backend, as route ids. */
const PAGES = [
	'/(app)',
	'/(app)/calendar',
	'/(app)/settings',
	'/(app)/settings/business',
	'/(app)/settings/categories',
	'/(app)/settings/discounts',
	'/(app)/settings/expenses',
	'/(app)/settings/money',
	'/(app)/settings/payment-types',
	'/(app)/settings/recipe-categories',
	'/(app)/settings/security',
	'/(app)/settings/selling',
	'/(app)/inventory',
	'/(app)/inventory/[id]',
	'/(app)/inventory/[id]/edit',
	'/(app)/inventory/count',
	'/(app)/inventory/new',
	'/(app)/inventory/shopping',
	'/(app)/recipes',
	'/(app)/recipes/[id]',
	'/(app)/recipes/[id]/edit',
	'/(app)/recipes/new',
	'/make',
	'/make/[recipeId]',
	'/make/[recipeId]/session',
	'/(app)/products',
	'/(app)/products/[id]',
	'/(app)/products/[id]/edit',
	'/(app)/products/new',
	'/(app)/package',
	'/(app)/package/[productId]',
	'/(app)/sessions',
	'/(app)/sessions/[id]',
	'/(app)/sessions/pack/[id]',
	'/(app)/orders',
	'/(app)/orders/[id]',
	'/(app)/orders/[id]/edit',
	'/(app)/orders/new',
	'/(app)/events',
	'/(app)/events/[id]',
	'/(app)/events/[id]/edit',
	'/(app)/events/new',
	'/(app)/expenses',
	'/(app)/expenses/[id]',
	'/(app)/expenses/new',
	'/(app)/sales',
	'/(app)/sales/[id]',
	'/(app)/reports',
	'/(app)/reports/events',
	'/(app)/reports/expenses',
	'/(app)/reports/export',
	'/(app)/reports/inventory',
	'/(app)/reports/orders',
	'/(app)/reports/products',
	'/(app)/reports/sales',
	'/(app)/reports/sales/booth',
	'/(app)/reports/sales/booth/[id]',
	'/(app)/reports/tax',
	'/(app)/reports/waste',
	'/sell',
	'/sell/leftovers'
];

/** Page routes with only actions: a backend file and no load, so no +page.ts. */
const ACTION_ONLY_PAGES = ['/(app)/inventory/import'];

/** Layouts that load through the backend, as route ids. */
const LAYOUTS = ['/(app)', '/make', '/sell'];

const folder = (id: string) => join(routes, ...id.split('/').filter(Boolean));

/** The route's own .svelte files (not those of routes below it). */
function svelteFiles(dir: string): string[] {
	return readdirSync(dir)
		.filter((name) => name.endsWith('.svelte'))
		.map((name) => join(dir, name));
}

describe('converted page routes', () => {
	for (const id of PAGES) {
		describe(id, () => {
			const dir = folder(id);
			it('has no +page.server.ts', () => {
				expect(existsSync(join(dir, '+page.server.ts'))).toBe(false);
			});
			it('has page.backend.ts and a +page.ts keyed to its route id', () => {
				expect(existsSync(join(dir, 'page.backend.ts'))).toBe(true);
				const file = join(dir, '+page.ts');
				expect(existsSync(file)).toBe(true);
				expect(readFileSync(file, 'utf8')).toContain(`'page:${id}'`);
			});
			it('takes forms from the backend enhance', () => {
				const wrong = svelteFiles(dir).filter((file) => {
					const text = readFileSync(file, 'utf8');
					const imp = /import\s*\{[^}]*\benhance\b[^}]*\}\s*from\s*'([^']*)'/.exec(text);
					return imp !== null && !imp[1].endsWith('backend/enhance');
				});
				expect(wrong).toEqual([]);
			});
			it('passes its enhance to ListRows', () => {
				const wrong = svelteFiles(dir).filter((file) => {
					const text = readFileSync(file, 'utf8');
					return /<ListRows[^>]*>/.test(text) && !/<ListRows[^>]*{enhance}/.test(text);
				});
				expect(wrong).toEqual([]);
			});
			it('passes its enhance to TillCard', () => {
				const wrong = svelteFiles(dir).filter((file) => {
					const text = readFileSync(file, 'utf8');
					// Each <TillCard ... /> tag, attributes and all (an action like "?/till" holds a slash).
					const tags = text.match(/<TillCard\b[\s\S]*?\/>/g) ?? [];
					return tags.some((tag) => !tag.includes('{enhance}'));
				});
				expect(wrong).toEqual([]);
			});
		});
	}
});

describe('converted page routes with only actions', () => {
	for (const id of ACTION_ONLY_PAGES) {
		describe(id, () => {
			const dir = folder(id);
			it('has page.backend.ts with actions, and no +page.server.ts or +page.ts', () => {
				expect(existsSync(join(dir, '+page.server.ts'))).toBe(false);
				expect(existsSync(join(dir, '+page.ts'))).toBe(false);
				const text = readFileSync(join(dir, 'page.backend.ts'), 'utf8');
				expect(text).toContain('export const actions');
				expect(text).not.toContain('export const load');
			});
			it('takes forms from the backend enhance', () => {
				const wrong = svelteFiles(dir).filter((file) => {
					const text = readFileSync(file, 'utf8');
					const imp = /import\s*\{[^}]*\benhance\b[^}]*\}\s*from\s*'([^']*)'/.exec(text);
					return imp !== null && !imp[1].endsWith('backend/enhance');
				});
				expect(wrong).toEqual([]);
			});
		});
	}
});

describe('converted layouts', () => {
	for (const id of LAYOUTS) {
		describe(id, () => {
			const dir = folder(id);
			it('has layout.backend.ts and a +layout.ts keyed to its route id, and no +layout.server.ts', () => {
				expect(existsSync(join(dir, '+layout.server.ts'))).toBe(false);
				expect(existsSync(join(dir, 'layout.backend.ts'))).toBe(true);
				const file = join(dir, '+layout.ts');
				expect(existsSync(file)).toBe(true);
				expect(readFileSync(file, 'utf8')).toContain(`'layout:${id}'`);
			});
		});
	}
});

describe('shared components of converted routes', () => {
	it('PhotoField and RecipeEditor use the backend enhance', () => {
		for (const file of [
			'src/lib/components/PhotoField.svelte',
			'src/routes/(app)/recipes/RecipeEditor.svelte'
		]) {
			const text = readFileSync(resolve(process.cwd(), file), 'utf8');
			expect(text, file).toContain('backend/enhance');
			expect(text, file).not.toContain('$app/forms');
		}
	});

	it('SettingsCard uses the backend enhance', () => {
		const text = readFileSync(
			resolve(process.cwd(), 'src/lib/components/SettingsCard.svelte'),
			'utf8'
		);
		expect(text).toContain('backend/enhance');
		expect(text).not.toContain('$app/forms');
	});
});

describe('routes that still load and save on the server', () => {
	/** Session, password and server-backup screens, as paths below src/routes. */
	const SERVER_ONLY = [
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

	function serverFiles(dir: string): string[] {
		return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
			const path = join(dir, entry.name);
			if (entry.isDirectory()) return serverFiles(path);
			return /^\+(page|layout)\.server\.ts$/.test(entry.name) ? [path] : [];
		});
	}

	it('are the only +page.server.ts and +layout.server.ts files left', () => {
		const found = serverFiles(routes)
			.map((file) => file.slice(routes.length + 1).replaceAll(sep, '/'))
			.sort();
		expect(found).toEqual([...SERVER_ONLY].sort());
	});
});
