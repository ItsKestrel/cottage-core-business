import { describe, it, expect } from 'vitest';
import { lockAction } from '../../src/lib/offline/lock-policy';

describe('lockAction', () => {
	it('online: locks on every page', () => {
		expect(lockAction({ path: '/sell', onLine: true, connection: 'online' })).toBe('lock');
		expect(lockAction({ path: '/reports', onLine: true, connection: 'unknown' })).toBe('lock');
		expect(lockAction({ path: '/', onLine: true, connection: 'signed-out' })).toBe('lock');
	});

	it('offline in Selling mode: waits, so selling stays usable', () => {
		expect(lockAction({ path: '/sell', onLine: false, connection: 'online' })).toBe('defer');
		expect(lockAction({ path: '/sell/leftovers', onLine: true, connection: 'offline' })).toBe(
			'defer'
		);
	});

	it('offline anywhere else: clears the screen', () => {
		expect(lockAction({ path: '/reports', onLine: false, connection: 'online' })).toBe('clear');
		expect(lockAction({ path: '/', onLine: true, connection: 'offline' })).toBe('clear');
		// Not Selling mode, just a name that starts the same.
		expect(lockAction({ path: '/sellers', onLine: false, connection: 'offline' })).toBe('clear');
		expect(lockAction({ path: '/settings/selling', onLine: false, connection: 'offline' })).toBe(
			'clear'
		);
	});
});
