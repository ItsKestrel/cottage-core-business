import { expect, type Page } from '@playwright/test';

/**
 * Waits until the recipe editor is live: its form sets data-hydrated="true" in onMount. Call it
 * after navigating to a new or edit page, before anything that needs the page's own handlers
 * (the item list opening, keyboard movement). Tests about typing before hydration skip it.
 */
export async function editorReady(page: Page) {
	await expect(page.locator('form.editor[data-hydrated="true"]')).toBeAttached();
}
