// Stored photos on screen: asked for through the transport, and let go of when they leave.
import { render } from 'svelte/server';
import AppImage from '../../src/lib/components/AppImage.svelte';
import DownloadLink from '../../src/lib/components/DownloadLink.svelte';
import { createRawSnippet } from 'svelte';
import { followImage } from '../../src/lib/image-source';
import type { ImageSource, Transport } from '../../src/lib/impl/types';

/** A transport whose images are answered by hand, in the order they were asked for. */
function slow() {
	const asked: { path: string; answer: (src: string) => void; fail: () => void }[] = [];
	const released: string[] = [];
	const transport: Pick<Transport, 'image'> = {
		image: (path) =>
			new Promise<ImageSource>((resolve, reject) =>
				asked.push({
					path,
					answer: (src) => resolve({ src, release: () => void released.push(src) }),
					fail: () => reject(new Error('no such file'))
				})
			)
	};
	return { transport, asked, released };
}
const settle = () => new Promise((r) => setTimeout(r));

function follow(transport: Pick<Transport, 'image'>) {
	const shown: (string | null)[] = [];
	const image = followImage(transport, (src) => shown.push(src));
	return { image, shown };
}

it('a synchronous answer is shown at once', () => {
	const { image, shown } = follow({ image: (path) => ({ src: path, release() {} }) });
	image.show('/products/p1/photo');
	expect(shown).toEqual(['/products/p1/photo']);
});

it('the same photo is asked for once', () => {
	const { transport, asked } = slow();
	const { image } = follow(transport);
	image.show('/a', 1);
	image.show('/a', 1);
	expect(asked).toHaveLength(1);
});

it('a new version asks for the image again and releases the old one', async () => {
	const { transport, asked, released } = slow();
	const { image, shown } = follow(transport);
	image.show('/a', 0);
	asked[0].answer('blob:1');
	await settle();
	image.show('/a', 1);
	// The old photo stays up until the new one is ready.
	expect(shown).toEqual(['blob:1']);
	expect(released).toEqual([]);
	asked[1].answer('blob:2');
	await settle();
	expect(shown).toEqual(['blob:1', 'blob:2']);
	expect(released).toEqual(['blob:1']);
});

it("another record's photo never stays up while the next one loads", async () => {
	const { transport, asked, released } = slow();
	const { image, shown } = follow(transport);
	image.show('/a');
	asked[0].answer('blob:a');
	await settle();
	image.show('/b');
	expect(shown.at(-1)).toBeNull();
	expect(released).toEqual(['blob:a']);
});

it('an answer that has been overtaken is released and not shown', async () => {
	const { transport, asked, released } = slow();
	const { image, shown } = follow(transport);
	image.show('/a', 0);
	image.show('/a', 1);
	asked[1].answer('blob:new');
	await settle();
	asked[0].answer('blob:old');
	await settle();
	expect(shown).toEqual(['blob:new']);
	expect(released).toEqual(['blob:old']);
});

it('an answer that arrives after stop() is released and not shown', async () => {
	const { transport, asked, released } = slow();
	const { image, shown } = follow(transport);
	image.show('/a');
	image.stop();
	asked[0].answer('blob:late');
	await settle();
	expect(shown).toEqual([]);
	expect(released).toEqual(['blob:late']);
});

it('stop() releases the photo on screen, and a removed photo is taken down', async () => {
	const { transport, asked, released } = slow();
	const { image, shown } = follow(transport);
	image.show('/a');
	asked[0].answer('blob:a');
	await settle();
	image.show(null);
	expect(shown).toEqual(['blob:a', null]);
	expect(released).toEqual(['blob:a']);
	image.show('/a');
	asked[1].answer('blob:a2');
	await settle();
	image.stop();
	expect(released).toEqual(['blob:a', 'blob:a2']);
});

it('an image that cannot be read shows nothing', async () => {
	const { transport, asked } = slow();
	const { image, shown } = follow(transport);
	image.show('/a');
	asked[0].fail();
	await settle();
	expect(shown.at(-1) ?? null).toBeNull();
});

it('the server draws a stored photo in the page it sends', () => {
	const { body } = render(AppImage, {
		props: { src: '/products/p1/photo', alt: '', class: 'thumb', width: 48, height: 48 }
	});
	const img = /<img[^>]*>/.exec(body)?.[0] ?? '';
	for (const part of [
		'src="/products/p1/photo"',
		'alt=""',
		'class="thumb"',
		'width="48"',
		'height="48"'
	])
		expect(img).toContain(part);
});

it('a download is a plain link', () => {
	const children = createRawSnippet(() => ({ render: () => '<span>Export CSV</span>' }));
	const link = (download?: boolean) =>
		/<a[^>]*>/.exec(
			render(DownloadLink, {
				props: { href: '/reports/export/sales', class: 'csv', download, children }
			}).body
		)![0];
	expect(link()).toContain('href="/reports/export/sales"');
	expect(link()).toContain('class="csv"');
	expect(link()).not.toContain('download');
	// Empty: any other value would be the saved file's name.
	expect(link(true)).toContain('download=""');
});
