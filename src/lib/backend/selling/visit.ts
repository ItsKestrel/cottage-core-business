import { redirect } from '@sveltejs/kit';
import { isSellingOnly } from '../../areas';
import type { BackendEvent } from '../types';

/**
 * Opening a selling page keeps the device in Selling mode until the PIN is given at /sell/exit.
 * The exit page itself doesn't call this, so a user who opens it directly isn't trapped.
 *
 * A link preload is a data request, and a hover must never enter Selling mode. A data request
 * goes by way of /sell/enter, which the router can't preload: a preload drops the redirect, a real
 * click follows it. A full page load is a real visit and enters here.
 */
export async function enterSellingOnVisit({
	user,
	selling,
	isDataRequest
}: Pick<BackendEvent, 'user' | 'selling' | 'isDataRequest'>): Promise<void> {
	if (!user || isSellingOnly(user.areas) || selling.active) return;
	if (isDataRequest) redirect(303, '/sell/enter');
	await selling.enter();
}
