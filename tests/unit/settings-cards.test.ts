import { createOwner } from '../../src/lib/server/users';
import { getSettings, updateSettings } from '../../src/lib/core/settings';
import { saveSettingsCard } from '../../src/lib/backend/settings-form';

let db: AppDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { load as moneyLoad } from '../../src/routes/(app)/settings/money/page.backend';
import { load as businessLoad } from '../../src/routes/(app)/settings/business/page.backend';
import { actions as moneyActions } from '../../src/routes/(app)/settings/money/page.backend';
import { testEvent } from './helpers/event';
import { openDb, type AppDb } from '../../src/lib/server/db';

const form = (values: Record<string, string>) => {
	const fd = new FormData();
	for (const [k, v] of Object.entries(values)) fd.set(k, v);
	return fd;
};

beforeEach(async () => {
	db = openDb(':memory:');
	await createOwner(db, {
		username: 'sam',
		displayName: 'Sam',
		password: 'password123',
		pin: '1234',
		businessName: 'A',
		currency: 'USD',
		timezone: 'UTC'
	});
});

describe('settings cards', () => {
	it('tax card saves only tax', async () => {
		await updateSettings(db, { costWindow: 3 });
		const r = await saveSettingsCard(db, 'tax', form({ taxMode: 'added', taxRatePercent: '8.25' }));
		expect(r).toEqual({ card: 'tax', saved: true });
		const s = (await getSettings(db))!;
		expect(s.taxRateBps).toBe(825);
		expect(s.taxMode).toBe('added');
		expect(s.businessName).toBe('A');
		expect(s.costWindow).toBe(3);
	});

	it('cost card with a new window recomputes', async () => {
		const { createItem, getItem } = await import('../../src/lib/core/inventory/items');
		const { recordOpening } = await import('../../src/lib/core/inventory/ledger');
		const item = await createItem(db, {
			name: 'Flour',
			kind: 'ingredient',
			dimension: 'mass',
			displayUnit: 'g'
		});
		for (const [i, c] of [0.2, 0.9].entries())
			await recordOpening(db, {
				itemId: item.id,
				qtyBase: 10,
				unitCostCents: c,
				occurredAt: 1000 + i,
				userId: null
			});
		expect((await getItem(db, item.id))!.avgCostCentsPerBase).toBeCloseTo(0.55);
		const r = await saveSettingsCard(
			db,
			'cost',
			form({ costWindow: '1', marginWarningPercent: '30' })
		);
		expect(r).toEqual({ card: 'cost', saved: true });
		expect((await getItem(db, item.id))!.avgCostCentsPerBase).toBe(0.9);
	});

	it('a bad value fails in its card only', async () => {
		const r = (await saveSettingsCard(
			db,
			'cost',
			form({ costWindow: '11', marginWarningPercent: '30' })
		)) as any;
		expect(r.status).toBe(400);
		expect(r.data.card).toBe('cost');
		expect(r.data.fields.costWindow).toBeTruthy();
		expect((await getSettings(db))!.costWindow).toBe(3);
	});

	it('a bad tax rate fails in the tax card', async () => {
		const r = (await saveSettingsCard(
			db,
			'tax',
			form({ taxMode: 'added', taxRatePercent: 'abc' })
		)) as any;
		expect(r.status).toBe(400);
		expect(r.data.card).toBe('tax');
		expect(r.data.fields.taxRateBps).toBeTruthy();
		expect((await getSettings(db))!.taxMode).toBe('off');
	});

	it('an invalid tax mode fails in the tax card', async () => {
		const r = (await saveSettingsCard(
			db,
			'tax',
			form({ taxMode: 'bogus', taxRatePercent: '5' })
		)) as any;
		expect(r.status).toBe(400);
		expect(r.data.card).toBe('tax');
		expect(r.data.fields.taxMode).toBeTruthy();
	});

	it('tax Off keeps the stored rate', async () => {
		await updateSettings(db, { taxMode: 'added', taxRateBps: 825 });
		await saveSettingsCard(db, 'tax', form({ taxMode: 'off', taxRatePercent: '8.25' }));
		const s = (await getSettings(db))!;
		expect(s.taxMode).toBe('off');
		expect(s.taxRateBps).toBe(825);
		await saveSettingsCard(db, 'tax', form({ taxMode: 'off', taxRatePercent: '' }));
		expect((await getSettings(db))!.taxRateBps).toBe(825);
	});

	it('locks: baking 0 allowed, auto-lock 0 refused', async () => {
		const ok = await saveSettingsCard(
			db,
			'locks',
			form({ autoLockMinutes: '5', bakingLockMinutes: '0' })
		);
		expect(ok).toEqual({ card: 'locks', saved: true });
		expect((await getSettings(db))!.bakingLockMinutes).toBe(0);
		const bad = (await saveSettingsCard(
			db,
			'locks',
			form({ autoLockMinutes: '0', bakingLockMinutes: '0' })
		)) as any;
		expect(bad.status).toBe(400);
		expect(bad.data.fields.autoLockMinutes).toBeTruthy();
	});

	it('barcodes: unchecked saves false', async () => {
		await updateSettings(db, { barcodeLookup: true });
		await saveSettingsCard(db, 'barcodes', form({}));
		expect((await getSettings(db))!.barcodeLookup).toBe(false);
		await saveSettingsCard(db, 'barcodes', form({ barcodeLookup: 'on' }));
		expect((await getSettings(db))!.barcodeLookup).toBe(true);
	});

	it('business: currency is upper-cased', async () => {
		await saveSettingsCard(
			db,
			'business',
			form({ businessName: 'B', currency: ' eur ', timezone: 'UTC' })
		);
		const s = (await getSettings(db))!;
		expect(s.currency).toBe('EUR');
		expect(s.businessName).toBe('B');
	});

	it('money exposes one action per card', () => {
		expect(Object.keys(moneyActions).sort()).toEqual(['cost', 'tax']);
	});

	it("load picks ?edit only for this page's cards", async () => {
		const ev = (q: string) => testEvent({ db, url: '/settings/money' + q });
		expect((await (moneyLoad as any)(ev('?edit=tax'))).edit).toBe('tax');
		expect((await (moneyLoad as any)(ev('?edit=locks'))).edit).toBeNull();
		expect((await (moneyLoad as any)(ev(''))).edit).toBeNull();
		expect((await (businessLoad as any)(ev('?edit=business'))).edit).toBe('business');
	});
});
