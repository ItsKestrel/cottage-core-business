import { expect, test, type Page } from '@playwright/test';
import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import journal from '../../drizzle/meta/_journal.json' with { type: 'json' };

// A connected device, played by fetch, against the built server. Runs after foundation.spec.ts,
// which creates Owner. Its own "Sy" records keep it apart from the other specs.
test.describe.configure({ mode: 'serial' });

const version = { migration: journal.entries.at(-1)!.when, actions: 1 };
const BASE = 'http://localhost:4173';

async function post(url: string, body: object, token = '') {
	const r = await fetch(url, {
		method: 'POST',
		headers: {
			'content-type': 'application/json',
			...(token ? { authorization: `Bearer ${token}` } : {})
		},
		body: JSON.stringify(body)
	});
	return { status: r.status, body: await r.json() };
}

async function signIn(page: Page) {
	await page.goto('/login');
	await page.getByLabel('Username').fill('Owner');
	await page.getByLabel('Password').fill('correct horse');
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).not.toHaveURL(/\/login/);
}

test('a device connects, sends, receives, copies everything and is disconnected', async ({
	page
}) => {
	const me = { username: 'Owner', deviceId: randomUUID(), label: 'Sy device', version };
	const wrong = await post(`${BASE}/sync/connect`, { ...me, password: 'not this one' });
	expect(wrong).toMatchObject({ status: 401, body: { code: 'sign-in' } });
	const connected = await post(`${BASE}/sync/connect`, { ...me, password: 'correct horse' });
	expect(connected.status).toBe(200);
	const { token, identity } = connected.body;
	const headers = {
		authorization: `Bearer ${token}`,
		'x-sync-version': JSON.stringify(version),
		'x-sync-identity': identity
	};
	const copy = await fetch(`${BASE}/sync/copy`, { headers });
	const since = Number(copy.headers.get('x-sync-number'));

	// Someone adds an item in the browser meanwhile.
	await signIn(page);
	await page.goto('/inventory/new');
	await page.getByLabel('Name').fill('Sy sugar');
	await page.getByRole('button', { name: 'Add item' }).click();
	await expect(page.getByRole('heading', { level: 1, name: 'Sy sugar' })).toBeVisible();

	// An order taken an hour ago without signal.
	const order = randomUUID();
	const at = Date.now() - 3_600_000;
	const action = {
		id: randomUUID(),
		at,
		version: 1,
		made: { order: [order] },
		kind: 'form',
		url: '/orders/new',
		fields: [
			['customerName', 'Sy Quinn'],
			['dueDate', new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10)],
			['fulfilment', 'pickup'],
			['line.id', ''],
			['line.kind', 'custom'],
			['line.productId', ''],
			['line.description', 'Sy cake'],
			['line.qty', '1'],
			['line.price', '20'],
			['line.recipeId', ''],
			['line.roughCost', ''],
			['line.taxable', '1']
		],
		files: []
	};
	const batch = {
		version,
		identity,
		clock: Date.now(),
		held: { ids: [], records: [] },
		matches: [],
		actions: [action]
	};
	const sent = await post(`${BASE}/sync/send`, batch, token);
	expect(sent.body).toMatchObject({
		answers: [{ id: action.id, outcome: 'applied' }],
		stopped: false
	});
	// The answer was lost, so it's sent again.
	expect(await post(`${BASE}/sync/send`, batch, token)).toEqual(sent);
	await page.goto(`/orders/${order}`);
	await expect(page.getByText('Sy cake').first()).toBeVisible();

	const asked = { version, identity, since, also: [] };
	const { rows } = (await post(`${BASE}/sync/receive`, asked, token)).body;
	const names = (table: string, field: string) =>
		rows
			.filter((r: { table: string }) => r.table === table)
			.map((r: { row: Record<string, unknown> }) => r.row[field]);
	expect(names('items', 'name')).toEqual(['Sy sugar']);
	expect(names('orders', 'id')).toEqual([order]);
	expect(names('orders', 'createdAt').every((t: number) => Math.abs(t - at) < 5000)).toBe(true);

	const file = path.join(os.tmpdir(), `sync-copy-${randomUUID()}.db`);
	const whole = await fetch(`${BASE}/sync/copy`, { headers });
	fs.writeFileSync(file, Buffer.from(await whole.arrayBuffer()));
	const db = new Database(file, { readonly: true });
	expect(db.pragma('integrity_check', { simple: true })).toBe('ok');
	expect(db.prepare('select customer_name from orders where id = ?').pluck().get(order)).toBe(
		'Sy Quinn'
	);
	db.close();
	fs.rmSync(file, { force: true });

	await page.goto('/settings/devices');
	const row = page.getByRole('listitem').filter({ hasText: 'Sy device' });
	await expect(row).toContainText('Last synced just now');
	await row.getByRole('button', { name: 'Disconnect' }).click();
	await expect(row).toHaveCount(0);
	expect(await post(`${BASE}/sync/receive`, asked, token)).toMatchObject({
		status: 401,
		body: { code: 'disconnected' }
	});
});

test('500 photos of 1 MB are listed and fetched without filling the memory', async () => {
	test.setTimeout(90_000);
	const MB = 1024 * 1024;
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cottage-photos-'));
	const base = 'http://localhost:4174';
	const server = spawn(
		process.execPath,
		[
			'--import',
			"data:text/javascript,process.on('message',()=>process.send(process.memoryUsage().rss))",
			'build'
		],
		{
			env: { ...process.env, DATA_DIR: dir, PORT: '4174', ORIGIN: base },
			stdio: ['ignore', 'ignore', 'ignore', 'ipc']
		}
	);
	const memory = () =>
		new Promise<number>((r) => {
			server.once('message', (n) => r(n as number));
			server.send('?');
		});
	try {
		await expect(async () => expect((await fetch(`${base}/health`)).ok).toBe(true)).toPass();
		const form = new URLSearchParams({
			businessName: 'Test Bakery',
			currency: 'USD',
			timezone: 'UTC',
			displayName: 'Quinn',
			username: 'quinn',
			password: 'correct horse',
			confirmPassword: 'correct horse',
			pin: '1234',
			confirmPin: '1234'
		});
		await fetch(`${base}/setup`, {
			method: 'POST',
			headers: { origin: base },
			body: form,
			redirect: 'manual'
		});
		const { body } = await post(`${base}/sync/connect`, {
			username: 'quinn',
			password: 'correct horse',
			deviceId: randomUUID(),
			label: 'Device',
			version
		});
		expect(body.token).toBeTruthy();
		const headers = {
			authorization: `Bearer ${body.token}`,
			'x-sync-version': JSON.stringify(version),
			'x-sync-identity': body.identity
		};
		fs.mkdirSync(path.join(dir, 'photos'), { recursive: true });
		for (let i = 0; i < 500; i++)
			fs.writeFileSync(path.join(dir, 'photos', `p${i}.jpg`), randomBytes(MB));

		const before = await memory();
		let most = before;
		const watch = setInterval(async () => (most = Math.max(most, await memory())), 200);
		const files = await (await fetch(`${base}/sync/files`, { headers })).json();
		expect(files).toHaveLength(500);
		let bytes = 0;
		const left = [...files];
		await Promise.all(
			Array.from({ length: 4 }, async () => {
				for (let f = left.pop(); f; f = left.pop()) {
					const r = await fetch(`${base}/sync/files/${f.area}/${f.name}`, { headers });
					const { byteLength } = await r.arrayBuffer();
					bytes += byteLength;
				}
			})
		);
		clearInterval(watch);
		most = Math.max(most, await memory());
		expect(bytes).toBe(500 * MB);
		console.log(`Memory rose by ${Math.round((most - before) / MB)} MB`);
		expect((most - before) / MB).toBeLessThan(300);
	} finally {
		const ended = new Promise((r) => server.once('exit', r));
		server.kill();
		await ended;
		fs.rmSync(dir, { recursive: true, force: true });
	}
});
