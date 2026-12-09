// `use:enhance` for pages served by a backend: the same contract as `$app/forms` `enhance`,
// posting through callAction instead of to the page's URL.
import { applyAction, type ActionResult, type SubmitFunction } from '$app/forms';
import { goto, refreshAll } from '$app/navigation';
import { callAction } from './client';

type Submitter = HTMLButtonElement | HTMLInputElement;

/** Read through a shallow clone, so an input named "action" or "method" can't hide the form's own. */
const clone = <T extends HTMLElement>(el: T) => HTMLElement.prototype.cloneNode.call(el) as T;

/** Whether `href` is the page we're on: same path, same search params in any order. */
function isCurrent(href: string): boolean {
	const to = new URL(href, location.href);
	const now = new URL(location.href);
	if (to.origin !== now.origin || to.pathname !== now.pathname) return false;
	const keys = new Set([...to.searchParams.keys(), ...now.searchParams.keys()]);
	for (const key of keys) {
		const a = to.searchParams.getAll(key).sort();
		const b = now.searchParams.getAll(key).sort();
		if (a.length !== b.length || a.some((v, i) => v !== b[i])) return false;
	}
	return true;
}

export function enhance<
	Success extends Record<string, unknown> | undefined = Record<string, any>,
	Failure extends Record<string, unknown> | undefined = Record<string, any>
>(form: HTMLFormElement, submit: SubmitFunction<Success, Failure> = () => {}) {
	/** What a form does without a callback: SvelteKit's default handling of the result. */
	async function fallback(opts: {
		result: ActionResult;
		reset?: boolean;
		refreshAll?: boolean;
		invalidateAll?: boolean;
		navigate?: boolean;
	}) {
		const { result, reset = true, navigate = true } = opts;
		const refresh = opts.refreshAll ?? opts.invalidateAll ?? result.type === 'success';
		if (result.type === 'success' && reset) HTMLFormElement.prototype.reset.call(form);
		const destination =
			navigate && result.type !== 'redirect' && result.location !== undefined
				? new URL(result.location, location.href)
				: undefined;
		if (!destination || destination.origin !== location.origin || isCurrent(destination.href)) {
			if (refresh && result.type !== 'redirect') await refreshAll();
			await applyAction(result);
			return;
		}
		// Landing on another page, as a native post would: open it, then show the result there.
		await goto(destination.href, { refreshAll: refresh });
		await applyAction(result);
	}

	async function onSubmit(event: SubmitEvent) {
		const submitter = event.submitter as Submitter | null;
		const method = submitter?.hasAttribute('formmethod')
			? submitter.formMethod
			: clone(form).method;
		if (method !== 'post') return;
		event.preventDefault();

		const action = new URL(
			// submitter.formAction is always set, so only honour it when the attribute is there
			submitter?.hasAttribute('formaction') ? submitter.formAction : clone(form).action
		);
		const formData = new FormData(form, submitter);
		const controller = new AbortController();
		let cancelled = false;
		const callback =
			(await submit({
				action,
				cancel: () => (cancelled = true),
				controller,
				formData,
				formElement: form,
				submitter: event.submitter
			})) ?? fallback;
		if (cancelled) return;

		let result: ActionResult;
		try {
			result = await callAction(action, formData, { signal: controller.signal });
		} catch (err) {
			if ((err as { name?: string })?.name === 'AbortError') return;
			result = { type: 'error', error: { status: 500, message: 'Internal Error' } };
		}
		if (result.type === 'error' && result.status === undefined) result.status = result.error.status;

		await callback({
			action,
			formData,
			formElement: form,
			update: (opts) => fallback({ result, ...opts }),
			result: result as ActionResult<Success, Failure>
		});
	}

	HTMLFormElement.prototype.addEventListener.call(
		form,
		'submit',
		onSubmit as unknown as EventListener
	);
	return {
		destroy() {
			HTMLFormElement.prototype.removeEventListener.call(
				form,
				'submit',
				onSubmit as unknown as EventListener
			);
		}
	};
}
