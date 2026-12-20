import type { IconVariant } from '@server/lib/branding/constants';
import { ICON_BACKGROUND, ICON_VARIANTS } from '@server/lib/branding/constants';

export type IconSourceErrorCode = 'unreadable' | 'notSquare' | 'tooSmall';

export class IconSourceError extends Error {
  constructor(public code: IconSourceErrorCode) {
    super(code);
    this.name = 'IconSourceError';
  }
}

const MIN_RASTER_SIZE = 512;
const MASKABLE_SCALE = 0.8;
const SQUARE_TOLERANCE = 0.01;

const isSvg = (file: File) =>
  file.type === 'image/svg+xml' || /\.svg$/i.test(file.name);

const loadImage = (url: string, size?: number): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const img = new Image();
    if (size) {
      // SVGs without an intrinsic size need an explicit drawing size.
      img.width = size;
      img.height = size;
    }
    img.onload = () => resolve(img);
    img.onerror = () => reject(new IconSourceError('unreadable'));
    img.src = url;
  });

const toPng = (canvas: HTMLCanvasElement): Promise<Blob> =>
  new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) {
        resolve(blob);
      } else {
        reject(new IconSourceError('unreadable'));
      }
    }, 'image/png');
  });

export const renderIconVariants = async (
  file: File
): Promise<Record<IconVariant, Blob>> => {
  const url = URL.createObjectURL(file);

  try {
    const svg = isSvg(file);
    const probe = await loadImage(url);
    const width = probe.naturalWidth;
    const height = probe.naturalHeight;

    // SVGs without an intrinsic size report 0x0 in some browsers; treat as square.
    const hasSize = width > 0 && height > 0;
    if (!hasSize && !svg) {
      throw new IconSourceError('unreadable');
    }
    if (hasSize && Math.abs(width / height - 1) > SQUARE_TOLERANCE) {
      throw new IconSourceError('notSquare');
    }
    if (!svg && Math.min(width, height) < MIN_RASTER_SIZE) {
      throw new IconSourceError('tooSmall');
    }

    const result = {} as Record<IconVariant, Blob>;

    for (const [variant, spec] of Object.entries(ICON_VARIANTS) as [
      IconVariant,
      (typeof ICON_VARIANTS)[IconVariant],
    ][]) {
      const { size, maskable, opaque } = spec;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new IconSourceError('unreadable');
      }
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';

      if (opaque) {
        ctx.fillStyle = ICON_BACKGROUND;
        ctx.fillRect(0, 0, size, size);
      }

      const drawSize = maskable ? size * MASKABLE_SCALE : size;
      const offset = (size - drawSize) / 2;
      const source = svg ? await loadImage(url, drawSize) : probe;
      ctx.drawImage(source, offset, offset, drawSize, drawSize);

      result[variant] = await toPng(canvas);
    }

    return result;
  } finally {
    URL.revokeObjectURL(url);
  }
};
