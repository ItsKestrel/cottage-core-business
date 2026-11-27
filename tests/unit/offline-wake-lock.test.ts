import { keepAwake } from '../../src/lib/offline/wake-lock';

function fakes(visible = true) {
	const sentinels: { release: ReturnType<typeof vi.fn> }[] = [];
	const request = vi.fn(async () => {
		const s = { release: vi.fn(async () => {}) };
		sentinels.push(s);
		return s;
	});
	let listener: (() => void) | undefined;
	const doc = {
		visibilityState: visible ? 'visible' : 'hidden',
		addEventListener: vi.fn((_t: 'visibilitychange', fn: () => void) => (listener = fn)),
		removeEventListener: vi.fn((_t: 'visibilitychange', fn: () => void) => {
			if (listener === fn) listener = undefined;
		})
	};
	const change = (state: string) => {
		doc.visibilityState = state;
		listener?.();
	};
	return { nav: { wakeLock: { request } }, doc, request, sentinels, change };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('keepAwake', () => {
	it('requests once on start when visible', async () => {
		const f = fakes();
		keepAwake(f.nav, f.doc);
		await flush();
		expect(f.request).toHaveBeenCalledTimes(1);
		expect(f.request).toHaveBeenCalledWith('screen');
	});
	it('does not request while hidden, but does once visible', async () => {
		const f = fakes(false);
		keepAwake(f.nav, f.doc);
		await flush();
		expect(f.request).not.toHaveBeenCalled();
		f.change('visible');
		await flush();
		expect(f.request).toHaveBeenCalledTimes(1);
	});
	it('requests again after hidden then visible', async () => {
		const f = fakes();
		keepAwake(f.nav, f.doc);
		await flush();
		f.change('hidden');
		f.change('visible');
		await flush();
		expect(f.request).toHaveBeenCalledTimes(2);
	});
	it('the cleanup releases the held sentinel and stops re-requesting', async () => {
		const f = fakes();
		const stop = keepAwake(f.nav, f.doc);
		await flush();
		stop();
		expect(f.sentinels[0].release).toHaveBeenCalledTimes(1);
		expect(f.doc.removeEventListener).toHaveBeenCalled();
		f.change('hidden');
		f.change('visible');
		await flush();
		expect(f.request).toHaveBeenCalledTimes(1);
	});
	it('releases a request still in flight at cleanup when it resolves', async () => {
		const f = fakes();
		const stop = keepAwake(f.nav, f.doc);
		stop();
		await flush();
		expect(f.sentinels[0].release).toHaveBeenCalledTimes(1);
	});
	it('does nothing without wakeLock', () => {
		const f = fakes();
		const stop = keepAwake({}, f.doc);
		expect(f.doc.addEventListener).not.toHaveBeenCalled();
		expect(() => stop()).not.toThrow();
	});
	it('a rejected request does not throw', async () => {
		const f = fakes();
		f.request.mockRejectedValueOnce(new Error('denied'));
		const stop = keepAwake(f.nav, f.doc);
		await flush();
		expect(() => stop()).not.toThrow();
	});
});
