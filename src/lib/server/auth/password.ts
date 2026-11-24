import { hash, verify } from '@node-rs/argon2';

// Algorithm.Argon2id = 2 (const enum, so use the literal)
const OPTS = { algorithm: 2, memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

export function hashSecret(s: string): Promise<string> {
	return hash(s, OPTS);
}

export async function verifySecret(hashed: string, s: string): Promise<boolean> {
	try {
		return await verify(hashed, s);
	} catch {
		return false;
	}
}

export function normalizeUsername(u: string): string {
	return u.trim().toLowerCase();
}

export function isValidUsername(u: string): boolean {
	return /^[a-z0-9._-]{3,32}$/.test(normalizeUsername(u));
}

export function isValidPassword(p: string): boolean {
	return typeof p === 'string' && p.length >= 8;
}

export function isValidPin(p: string): boolean {
	return typeof p === 'string' && /^\d{4,6}$/.test(p);
}
