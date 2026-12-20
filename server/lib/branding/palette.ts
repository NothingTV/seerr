import type { PaletteStop } from '@server/lib/branding/constants';
import { PALETTE_STOPS } from '@server/lib/branding/constants';
import type { BrandingSettings } from '@server/lib/settings';

type Rgb = [number, number, number];
type Oklch = { l: number; c: number; h: number };

// Tailwind 3 `indigo`, the shape every generated palette follows.
const REFERENCE_HEX: Record<PaletteStop, string> = {
  50: '#eef2ff',
  100: '#e0e7ff',
  200: '#c7d2fe',
  300: '#a5b4fc',
  400: '#818cf8',
  500: '#6366f1',
  600: '#4f46e5',
  700: '#4338ca',
  800: '#3730a3',
  900: '#312e81',
  950: '#1e1b4b',
};

export const isHexColor = (value: unknown): value is string =>
  typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value);

const hexToRgb = (hex: string): Rgb => [
  parseInt(hex.slice(1, 3), 16),
  parseInt(hex.slice(3, 5), 16),
  parseInt(hex.slice(5, 7), 16),
];

const toLinear = (channel: number) => {
  const v = channel / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};

const fromLinear = (v: number) =>
  v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;

const rgbToOklch = ([r, g, b]: Rgb): Oklch => {
  const lr = toLinear(r);
  const lg = toLinear(g);
  const lb = toLinear(b);
  const l = Math.cbrt(
    0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb
  );
  const m = Math.cbrt(
    0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb
  );
  const s = Math.cbrt(
    0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb
  );
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return {
    l: L,
    c: Math.hypot(a, bb),
    h: Math.atan2(bb, a),
  };
};

// Linear sRGB (unclamped) for an OKLCH colour.
const oklchToLinear = ({ l: L, c, h }: Oklch): Rgb => {
  const a = c * Math.cos(h);
  const b = c * Math.sin(h);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
};

const EPSILON = 1e-6;
const inGamut = (rgb: Rgb) =>
  rgb.every((v) => v >= -EPSILON && v <= 1 + EPSILON);

const oklchToRgb = (color: Oklch): Rgb => {
  let linear = oklchToLinear(color);
  if (!inGamut(linear)) {
    let low = 0;
    let high = color.c;
    for (let i = 0; i < 30; i++) {
      const mid = (low + high) / 2;
      if (inGamut(oklchToLinear({ ...color, c: mid }))) {
        low = mid;
      } else {
        high = mid;
      }
    }
    linear = oklchToLinear({ ...color, c: low });
  }
  return linear.map((v) =>
    Math.min(
      255,
      Math.max(0, Math.round(fromLinear(Math.min(1, Math.max(0, v))) * 255))
    )
  ) as Rgb;
};

const REFERENCE = Object.fromEntries(
  PALETTE_STOPS.map((stop) => [stop, rgbToOklch(hexToRgb(REFERENCE_HEX[stop]))])
) as Record<PaletteStop, Oklch>;

export const buildPalette = (hex: string): Record<PaletteStop, string> => {
  const input = rgbToOklch(hexToRgb(hex));
  const lightest = REFERENCE[50].l;
  const darkest = REFERENCE[950].l;
  const base = REFERENCE[600];

  const palette = {} as Record<PaletteStop, string>;
  for (const stop of PALETTE_STOPS) {
    if (stop === 600) {
      palette[stop] = hexToRgb(hex).join(' ');
      continue;
    }
    const ref = REFERENCE[stop];
    let l: number;
    if (stop < 600) {
      const t = (ref.l - base.l) / (lightest - base.l);
      l = input.l + t * (Math.max(lightest, input.l) - input.l);
    } else {
      const t = (base.l - ref.l) / (base.l - darkest);
      l = input.l - t * (input.l - Math.min(darkest, input.l));
    }
    const c = (input.c * ref.c) / base.c;
    palette[stop] = oklchToRgb({ l, c, h: input.h }).join(' ');
  }
  return palette;
};

const declarations = (prefix: string, hex: string) => {
  const palette = buildPalette(hex);
  return PALETTE_STOPS.map(
    (stop) => `--color-${prefix}-${stop}: ${palette[stop]};`
  ).join('');
};

export const paletteCss = (
  branding: Pick<BrandingSettings, 'accentColor' | 'gradientEndColor'>
): string => {
  const rules: string[] = [];
  if (isHexColor(branding.accentColor)) {
    rules.push(declarations('accent', branding.accentColor));
  }
  if (isHexColor(branding.gradientEndColor)) {
    rules.push(declarations('gradient', branding.gradientEndColor));
  }
  return rules.length ? `:root:root{${rules.join('')}}` : '';
};
