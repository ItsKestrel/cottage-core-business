let tail: Promise<unknown> = Promise.resolve();

// Runs calls strictly one after another, so two requests never interleave on the database.
// A rejected call doesn't stop the ones queued behind it.
export function runExclusive<T>(fn: () => Promise<T>): Promise<T> {
	const run = tail.then(fn, fn);
	tail = run.catch(() => undefined);
	return run;
}
