export type ToastTone = 'info' | 'warning';
export type ToastMessage = { message: string; details?: string[]; tone: ToastTone };

const INFO_MS = 5000;

let current = $state<(ToastMessage & { id: number }) | null>(null);
let timer: ReturnType<typeof setTimeout> | undefined;
let nextId = 0;

/**
 * One toast at a time; a new one replaces the current one. Info toasts hide after 5 seconds,
 * warning toasts stay until dismissed or the page changes.
 */
export const toast = {
	get current() {
		return current;
	},
	show(t: ToastMessage) {
		clearTimeout(timer);
		const id = ++nextId;
		current = { ...t, details: t.details ?? [], id };
		if (t.tone === 'info')
			timer = setTimeout(() => {
				if (current?.id === id) current = null;
			}, INFO_MS);
	},
	dismiss() {
		clearTimeout(timer);
		current = null;
	}
};
