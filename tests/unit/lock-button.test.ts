import { render } from 'svelte/server';
import LockButton from '../../src/lib/components/LockButton.svelte';
import { platform } from '../../src/lib/impl/platform';

const html = () =>
	render(LockButton, { props: { class: 'quiet' } })
		.body.replace(/<!--.*?-->/g, '')
		.trim();

describe('LockButton', () => {
	afterEach(() => void (platform.lock = null));

	it("posts to the server's lock page on the web", () => {
		expect(html()).toBe(
			'<form method="post" action="/lock"><button type="submit" class="quiet">Lock</button></form>'
		);
	});

	it('is a plain button where the device locks itself', () => {
		platform.lock = () => {};
		expect(html()).toBe('<button type="button" class="quiet">Lock</button>');
	});
});
