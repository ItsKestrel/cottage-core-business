import { getDb } from '../../lib/server/db';
import { getSettings } from '../../lib/core/settings';
import type { RequestHandler } from './$types';
import { runExclusive } from '../../lib/core/db/lock';

// Light theme tokens from src/app.css: --bg and --accent.
const BACKGROUND = '#fffdf8';
const THEME = '#8a5a2b';

// Public (like /health): the browser fetches it without the session cookie.
export const GET: RequestHandler = () =>
	runExclusive(async () => {
		const name = (await getSettings(getDb()))?.businessName ?? 'My Business';
		const manifest = {
			name,
			short_name: [...name].slice(0, 12).join('').trimEnd(),
			start_url: '/',
			scope: '/',
			display: 'standalone',
			background_color: BACKGROUND,
			theme_color: THEME,
			icons: [
				{ src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
				{ src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
				{ src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
			]
		};
		return new Response(JSON.stringify(manifest), {
			headers: { 'Content-Type': 'application/manifest+json' }
		});
	});
