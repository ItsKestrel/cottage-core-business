import { asc, eq } from 'drizzle-orm';
import type { CoreDb } from '../db/types';
import { payees } from '../db/schema';
import { ValidationError } from '../errors';
import { nameKey } from '../inventory/items';

export type Payee = { id: string; name: string };

export function findOrCreatePayee(db: CoreDb, name: string): Payee {
	const clean = name.trim().replace(/\s+/g, ' ');
	if (clean.length < 1 || clean.length > 60) {
		throw new ValidationError({ payee: 'Enter who was paid' });
	}
	const key = nameKey(clean);
	const found = db.select().from(payees).where(eq(payees.nameKey, key)).get();
	if (found) return { id: found.id, name: found.name };
	const id = crypto.randomUUID();
	db.insert(payees).values({ id, name: clean, nameKey: key, createdAt: Date.now() }).run();
	return { id, name: clean };
}

export function listPayees(db: CoreDb): Payee[] {
	return db
		.select({ id: payees.id, name: payees.name })
		.from(payees)
		.orderBy(asc(payees.name))
		.all();
}
