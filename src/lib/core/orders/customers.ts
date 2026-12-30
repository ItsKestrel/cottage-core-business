import { desc, eq, sql } from 'drizzle-orm';
import type { CoreDb } from '../db/types';
import { customers } from '../db/schema';
import { ValidationError } from '../errors';
import { nameKey } from '../../name-key';
import { clock, newId, reuseId } from '../action-scope';

export type CustomerRow = typeof customers.$inferSelect;

export type CustomerInput = { name: string; phone?: string; email?: string; notes?: string };

/**
 * Finds the customer with this name (ignoring case and spacing) or makes one.
 * Phone, email and notes are filled in when given; a blank leaves what is saved.
 */
export async function findOrCreateCustomer(
	db: CoreDb,
	input: CustomerInput,
	now: number = clock()
): Promise<CustomerRow> {
	const name = input.name.trim().replace(/\s+/g, ' ');
	if (name.length < 1 || name.length > 60) {
		throw new ValidationError({ customer: 'Enter the customer name (up to 60 letters)' });
	}
	const key = nameKey(name);
	const phone = input.phone?.trim() || null;
	const email = input.email?.trim() || null;
	const notes = input.notes?.trim() || null;
	const found = await db.select().from(customers).where(eq(customers.nameKey, key)).get();
	if (found) {
		reuseId('customer', key, found.id);
		const fill = {
			...(phone ? { phone } : {}),
			...(email ? { email } : {}),
			...(notes ? { notes } : {})
		};
		if (Object.keys(fill).length === 0) return found;
		return await db.update(customers).set(fill).where(eq(customers.id, found.id)).returning().get();
	}
	return await db
		.insert(customers)
		.values({ id: newId('customer', key), name, nameKey: key, phone, email, notes, createdAt: now })
		.returning()
		.get();
}

function escapeLike(s: string): string {
	return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** Names starting with `q` first, then names containing it; newest order first within each. */
export async function searchCustomers(db: CoreDb, q: string, limit = 8): Promise<CustomerRow[]> {
	const key = nameKey(q);
	const order = [desc(sql`coalesce(${customers.lastOrderAt}, 0)`), desc(customers.createdAt)];
	const pattern = (p: string) => sql`${customers.nameKey} like ${p} escape '\\'`;
	if (key === '')
		return await db
			.select()
			.from(customers)
			.orderBy(...order)
			.limit(limit)
			.all();
	const esc = escapeLike(key);
	const starts = await db
		.select()
		.from(customers)
		.where(pattern(`${esc}%`))
		.orderBy(...order)
		.limit(limit)
		.all();
	if (starts.length >= limit) return starts;
	const seen = new Set(starts.map((c) => c.id));
	const contains = (
		await db
			.select()
			.from(customers)
			.where(pattern(`%${esc}%`))
			.orderBy(...order)
			.all()
	).filter((c) => !seen.has(c.id));
	return [...starts, ...contains].slice(0, limit);
}
