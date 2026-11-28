import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { contrastRatio } from '../../src/lib/contrast';

const css = readFileSync('src/app.css', 'utf8');

function parseTokens(block: string): Record<string, string> {
	const out: Record<string, string> = {};
	for (const m of block.matchAll(/--([\w-]+):\s*([^;]+);/g)) out[m[1]] = m[2].trim();
	return out;
}

function block(re: RegExp, what: string): string {
	const m = re.exec(css);
	if (!m) throw new Error(`app.css: ${what} block not found`);
	return m[1];
}
const lightBlock = block(/:root\s*\{([^}]*)\}/, 'light :root');
const darkBlock = block(/:root\[data-theme='dark'\]\s*\{([^}]*)\}/, 'dark :root');
const themes: Record<string, Record<string, string>> = {
	light: parseTokens(lightBlock),
	dark: parseTokens(darkBlock)
};

const pairs: [string, string, number][] = [
	['text', 'bg', 4.5],
	['text-dim', 'bg', 4.5],
	['text', 'surface-alt', 4.5],
	['accent-text', 'accent', 4.5],
	['warn', 'warn-soft', 4.5],
	['warn', 'bg', 4.5],
	// The Selling pill's danger tone: bg-coloured text on danger.
	['bg', 'danger', 4.5],
	['accent', 'bg', 4.5],
	['text-dim', 'surface-alt', 4.5],
	['text-dim', 'accent-soft', 4.5],
	['text', 'accent-soft', 4.5],
	['accent', 'surface-alt', 4.5],
	['accent', 'accent-soft', 4.5],
	['accent-2', 'bg', 4.5],
	// Charts: the cost segment only needs to read as a fill; profit and the readout carry values.
	['chart-profit', 'bg', 3],
	['chart-bar', 'bg', 3],
	['chart-cost', 'bg', 1.4]
];
const badges = [1, 2, 3, 4, 5, 6, 7, 8];

describe('palette', () => {
	for (const [theme, t] of Object.entries(themes)) {
		for (const [a, b, min] of pairs) {
			it(`${theme}: ${a} on ${b} >= ${min}`, () => {
				expect(contrastRatio(t[a], t[b])).toBeGreaterThanOrEqual(min);
			});
		}
		it.each(badges)(`${theme}: badge-text on badge-%i >= 4.5`, (n) => {
			expect(contrastRatio(t['badge-text'], t[`badge-${n}`])).toBeGreaterThanOrEqual(4.5);
		});
		it.each(badges.flatMap((n) => ['bg', 'surface-alt'].map((bg) => [n, bg] as const)))(
			`${theme}: badge-%i fill against %s >= 3`,
			(n, bg) => {
				expect(contrastRatio(t[`badge-${n}`], t[bg])).toBeGreaterThanOrEqual(3);
			}
		);
	}

	it('light values match the global constraints', () => {
		expect(themes.light).toMatchObject({
			bg: '#fffdf8',
			'surface-alt': '#f6f1ea',
			text: '#2b2420',
			'text-dim': '#7a6a5c',
			border: '#e6dccd',
			accent: '#8a5a2b',
			'accent-text': '#ffffff',
			'accent-soft': '#f7efe5',
			warn: '#8a5a00',
			'warn-soft': '#fff4d6',
			'accent-2': '#3f6e8c'
		});
	});

	it('defines the recipe font', () => {
		expect(themes.light['font-recipe']).toBe("Georgia, 'Times New Roman', serif");
	});

	it('contrastRatio black on white is 21', () => {
		expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 1);
	});
});
