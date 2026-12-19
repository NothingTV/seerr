import { PALETTE_STOPS } from '@server/lib/branding/constants';
import {
  buildPalette,
  isHexColor,
  paletteCss,
} from '@server/lib/branding/palette';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import colors from 'tailwindcss/colors';

const hexToRgb = (hex: string): [number, number, number] => [
  parseInt(hex.slice(1, 3), 16),
  parseInt(hex.slice(3, 5), 16),
  parseInt(hex.slice(5, 7), 16),
];

const hexToTriplet = (hex: string) => hexToRgb(hex).join(' ');

const lightness = (triplet: string) => {
  const [r, g, b] = triplet.split(' ').map((c) => {
    const v = Number(c) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
};

describe('isHexColor', () => {
  it('accepts only #rrggbb', () => {
    assert.equal(isHexColor('#4F46E5'), true);
    assert.equal(isHexColor('#fff'), false);
    assert.equal(isHexColor('4f46e5'), false);
    assert.equal(isHexColor('#4f46e5;}'), false);
    assert.equal(isHexColor(null), false);
  });
});

describe('buildPalette', () => {
  it('uses the input colour exactly for stop 600', () => {
    assert.equal(buildPalette('#10b981')[600], '16 185 129');
  });

  for (const input of ['#10b981', '#ef4444', '#0a0a0a', '#fafafa']) {
    it(`produces valid, lightness-ordered stops for ${input}`, () => {
      const palette = buildPalette(input);
      let previous = Infinity;
      for (const stop of PALETTE_STOPS) {
        assert.match(palette[stop], /^\d{1,3} \d{1,3} \d{1,3}$/);
        palette[stop].split(' ').forEach((c) => assert.ok(Number(c) <= 255));
        const l = lightness(palette[stop]);
        assert.ok(l <= previous + 1e-9, `stop ${stop} is lighter than before`);
        previous = l;
      }
    });
  }

  it('stays close to Tailwind indigo when given indigo-600', () => {
    const palette = buildPalette('#4f46e5');
    for (const stop of PALETTE_STOPS) {
      const expected = hexToRgb(colors.indigo[stop]);
      const actual = palette[stop].split(' ').map(Number);
      expected.forEach((c, i) =>
        assert.ok(
          Math.abs(c - actual[i]) <= 12,
          `stop ${stop} channel ${i}: ${actual[i]} vs ${c}`
        )
      );
    }
  });
});

describe('paletteCss', () => {
  it('is empty when no colours are set', () => {
    assert.equal(paletteCss({}), '');
  });

  it('only overrides the colours that are set', () => {
    const css = paletteCss({ accentColor: '#10b981' });
    // Doubled selector so it beats the :root defaults whatever the CSS order.
    assert.ok(css.startsWith(':root:root{'));
    assert.ok(css.includes('--color-accent-600: 16 185 129'));
    assert.ok(!css.includes('--color-gradient-'));
  });

  it('overrides the gradient colours when set', () => {
    const css = paletteCss({ gradientEndColor: '#10b981' });
    assert.ok(css.includes('--color-gradient-600: 16 185 129'));
    assert.ok(!css.includes('--color-accent-'));
  });
});

describe('default palette in globals.css', () => {
  const css = readFileSync(
    join(__dirname, '../../../src/styles/globals.css'),
    'utf8'
  );

  for (const [name, variable, reference] of [
    ['accent', 'accent', colors.indigo],
    ['gradient', 'gradient', colors.purple],
  ] as const) {
    it(`keeps --color-${name}-* equal to Tailwind defaults`, () => {
      for (const stop of PALETTE_STOPS) {
        const match = css.match(
          new RegExp(`--color-${variable}-${stop}:\\s*([\\d ]+);`)
        );
        assert.ok(match, `missing --color-${variable}-${stop}`);
        assert.equal(match[1].trim(), hexToTriplet(reference[stop]));
      }
    });
  }
});
