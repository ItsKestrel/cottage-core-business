import { downscaleImage } from '../../src/lib/image';

type Ctx = {
	fillStyle: string;
	fillRect: ReturnType<typeof vi.fn>;
	drawImage: ReturnType<typeof vi.fn>;
};

function setup(opts: { ctx?: boolean; drawThrows?: boolean } = {}) {
	const calls: string[] = [];
	const bitmap = { width: 4000, height: 3000, close: vi.fn(() => calls.push('close')) };
	const ctx: Ctx = {
		fillStyle: '',
		fillRect: vi.fn(() => calls.push(`fill ${ctx.fillStyle}`)),
		drawImage: vi.fn(() => {
			if (opts.drawThrows) throw new Error('draw failed');
			calls.push('draw');
		})
	};
	const canvas = {
		width: 0,
		height: 0,
		getContext: () => (opts.ctx === false ? null : ctx),
		toBlob: (cb: (b: Blob) => void) => cb(new Blob(['jpeg'], { type: 'image/jpeg' }))
	};
	vi.stubGlobal(
		'createImageBitmap',
		vi.fn(async () => bitmap)
	);
	vi.stubGlobal('document', { createElement: () => canvas });
	return { calls, bitmap, ctx, canvas };
}

const photo = new File(['png'], 'r.png', { type: 'image/png' });

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('downscaleImage', () => {
	it('paints white under the photo, then shrinks it to a JPEG', async () => {
		const { calls, canvas } = setup();
		const out = await downscaleImage(photo);
		expect(calls).toEqual(['fill #fff', 'draw', 'close']);
		expect([canvas.width, canvas.height]).toEqual([2000, 1500]);
		expect(out).toMatchObject({ name: 'receipt.jpg', type: 'image/jpeg' });
	});

	it('closes the bitmap and keeps the original when drawing is not possible', async () => {
		const noCtx = setup({ ctx: false });
		expect(await downscaleImage(photo)).toBe(photo);
		expect(noCtx.bitmap.close).toHaveBeenCalledOnce();

		const throws = setup({ drawThrows: true });
		expect(await downscaleImage(photo)).toBe(photo);
		expect(throws.bitmap.close).toHaveBeenCalledOnce();
	});
});
