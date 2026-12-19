export const LOGO_ASSETS = {
  'logo-full': { setting: 'logoFull', defaultFile: 'logo_full.svg' },
  'logo-stacked': { setting: 'logoStacked', defaultFile: 'logo_stacked.svg' },
} as const;

export type LogoAsset = keyof typeof LOGO_ASSETS;

export const ICON_VARIANTS = {
  'icon-16': {
    size: 16,
    maskable: false,
    opaque: false,
    defaultFile: 'favicon-16x16.png',
  },
  'icon-32': {
    size: 32,
    maskable: false,
    opaque: false,
    defaultFile: 'favicon-32x32.png',
  },
  'icon-180': {
    size: 180,
    maskable: false,
    opaque: true,
    defaultFile: 'apple-touch-icon.png',
  },
  'icon-192': {
    size: 192,
    maskable: false,
    opaque: false,
    defaultFile: 'android-chrome-192x192.png',
  },
  'icon-512': {
    size: 512,
    maskable: false,
    opaque: false,
    defaultFile: 'android-chrome-512x512.png',
  },
  'icon-192-maskable': {
    size: 192,
    maskable: true,
    opaque: true,
    defaultFile: 'android-chrome-192x192_maskable.png',
  },
  'icon-512-maskable': {
    size: 512,
    maskable: true,
    opaque: true,
    defaultFile: 'android-chrome-512x512_maskable.png',
  },
  'icon-login': {
    size: 64,
    maskable: false,
    opaque: false,
    defaultFile: 'os_icon.svg',
  },
} as const;

export type IconVariant = keyof typeof ICON_VARIANTS;

export type BrandingFileName = LogoAsset | IconVariant;

export const ICON_BACKGROUND = '#1f2937';

export const PALETTE_STOPS = [
  50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950,
] as const;

export type PaletteStop = (typeof PALETTE_STOPS)[number];

export const ANNOUNCEMENT_MAX_LENGTH = 500;

// Stock look: indigo-600 to purple-600 (palette stop 600 is the picked colour).
export const DEFAULT_ACCENT_COLOR = '#4f46e5';
export const DEFAULT_GRADIENT_END_COLOR = '#9333ea';
