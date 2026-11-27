import { sortEntries, type QueueEntry, type QueueStore } from './queue';

const DB = 'cottage-sell';
const STORE = 'queue';

function open(): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		const req = indexedDB.open(DB, 1);
		req.onupgradeneeded = () => {
			req.result.createObjectStore(STORE, { keyPath: 'id' });
		};
		req.onsuccess = () => resolve(req.result);
		req.onerror = () => reject(req.error);
	});
}

/** Runs one request in a transaction and resolves once the transaction commits. */
async function run<T>(
	mode: IDBTransactionMode,
	fn: (s: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
	const db = await open();
	return new Promise<T>((resolve, reject) => {
		const tx = db.transaction(STORE, mode);
		const req = fn(tx.objectStore(STORE));
		tx.oncomplete = () => {
			db.close();
			resolve(req.result);
		};
		tx.onabort = tx.onerror = () => {
			db.close();
			reject(tx.error ?? req.error);
		};
	});
}

export function idbStore(): QueueStore {
	return {
		async all() {
			return sortEntries(await run<QueueEntry[]>('readonly', (s) => s.getAll()));
		},
		async put(e) {
			await run('readwrite', (s) => s.put(e));
		},
		async delete(id) {
			await run('readwrite', (s) => s.delete(id));
		}
	};
}
