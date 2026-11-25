import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

async function signIn(page: Page, username: string, password: string) {
	await page.goto('/login');
	await page.getByLabel('Username').fill(username);
	await page.getByLabel('Password').fill(password);
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).not.toHaveURL(/\/login/);
}

test('light is the default even when the system prefers dark', async ({ browser }) => {
	const context = await browser.newContext({ colorScheme: 'dark' });
	const page = await context.newPage();
	await signIn(page, 'Owner', 'correct horse');
	await page.goto('/');
	await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
	await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(255, 253, 248)');
	await context.close();
});

const css = readFileSync('src/app.css', 'utf8');
const hexToRgb = (hex: string) => {
	const n = parseInt(hex.slice(1), 16);
	return `rgb(${n >> 16}, ${(n >> 8) & 255}, ${n & 255})`;
};
const LIGHT_BG = hexToRgb(/:root\s*\{[^}]*--bg:\s*(#[0-9a-f]{6})/i.exec(css)![1]);
const DARK_BG = hexToRgb(/data-theme='dark'\]\s*\{[^}]*--bg:\s*(#[0-9a-f]{6})/i.exec(css)![1]);

test('the switch turns dark mode on, without a flash on reload', async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 800 });
	await signIn(page, 'Owner', 'correct horse');
	await page.goto('/');
	const sw = page.getByRole('button', { name: 'Dark mode' });
	await sw.click();
	await expect(sw).toHaveAttribute('aria-pressed', 'true');
	await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
	await expect(page.locator('body')).toHaveCSS('background-color', DARK_BG);

	const res = await page.request.get('/');
	expect(await res.text()).toContain('data-theme="dark"');

	await page.reload();
	await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
	await expect(page.getByRole('button', { name: 'Dark mode' })).toHaveAttribute(
		'aria-pressed',
		'true'
	);

	await page.getByRole('button', { name: 'Dark mode' }).click();
	await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
	await expect(page.locator('body')).toHaveCSS('background-color', LIGHT_BG);
	await page.context().clearCookies({ name: 'theme' });
});

test('both switches on More agree', async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 800 });
	await signIn(page, 'Owner', 'correct horse');
	await page.goto('/more');
	const both = page.getByRole('button', { name: 'Dark mode' });
	await expect(both).toHaveCount(2);
	await both.first().click();
	await expect(both.first()).toHaveAttribute('aria-pressed', 'true');
	await expect(both.last()).toHaveAttribute('aria-pressed', 'true');
	await both.last().click();
	await expect(both.first()).toHaveAttribute('aria-pressed', 'false');
	await expect(both.last()).toHaveAttribute('aria-pressed', 'false');
	await page.context().clearCookies({ name: 'theme' });
});

test('phones find the switch on the More page', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 800 });
	await signIn(page, 'Owner', 'correct horse');
	await page.goto('/more');
	const sw = page.getByRole('button', { name: 'Dark mode' });
	await expect(sw).toBeVisible();
	await sw.click();
	await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
	await sw.click();
	await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
	await page.context().clearCookies({ name: 'theme' });
});
