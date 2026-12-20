import {
  ICON_VARIANTS,
  LOGO_ASSETS,
  type IconVariant,
  type LogoAsset,
} from '@server/lib/branding/constants';
import { getSettings } from '@server/lib/settings';
import { appDataPath } from '@server/utils/appDataVolume';
import fs from 'fs/promises';
import path from 'path';

type ImageType = 'png' | 'jpeg' | 'webp' | 'svg';

const EXTENSIONS: Record<ImageType, string> = {
  png: 'png',
  jpeg: 'jpg',
  webp: 'webp',
  svg: 'svg',
};

const CONTENT_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  svg: 'image/svg+xml',
};

const PNG_SIGNATURE = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);

export class BrandingError extends Error {
  public status = 400;

  constructor(message: string) {
    super(message);
    this.name = 'BrandingError';
  }
}

export const brandingDir = (): string => path.join(appDataPath(), 'branding');

const stagingDir = (): string => path.join(brandingDir(), '.staging');

const publicDir = (): string => path.join(__dirname, '../../../public');

const ensureDir = async (dir: string): Promise<void> => {
  await fs.mkdir(dir, { recursive: true });
};

const hasOwn = (obj: object, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(obj, key);

function assertLogoAsset(asset: string): asserts asset is LogoAsset {
  if (!hasOwn(LOGO_ASSETS, asset)) {
    throw new BrandingError('Unknown logo.');
  }
}

function assertIconVariant(variant: string): asserts variant is IconVariant {
  if (!hasOwn(ICON_VARIANTS, variant)) {
    throw new BrandingError('Unknown icon variant.');
  }
}

const newVersion = (): string =>
  Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

export const pngSize = (
  buf: Buffer
): { width: number; height: number } | null => {
  if (
    buf.length < 24 ||
    !buf.subarray(0, 8).equals(PNG_SIGNATURE) ||
    buf.toString('ascii', 12, 16) !== 'IHDR'
  ) {
    return null;
  }
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
};

const skipWhitespace = (text: string, pos: number): number => {
  while (pos < text.length && /\s/.test(text[pos])) {
    pos++;
  }
  return pos;
};

// Index after the closing '>' of a doctype whose name starts at `pos`, or -1
const doctypeEnd = (text: string, pos: number): number => {
  while (pos < text.length && text[pos] !== '[' && text[pos] !== '>') {
    pos++;
  }
  if (text[pos] === '>') {
    return pos + 1;
  }
  // Internal subset: ends at the first ']' that is followed by '>'
  let close = text.indexOf(']', pos);
  while (close !== -1) {
    const after = skipWhitespace(text, close + 1);
    if (text[after] === '>') {
      return after + 1;
    }
    close = text.indexOf(']', close + 1);
  }
  return -1;
};

// Walks the prolog with indexOf: a single regex for it backtracks exponentially
// on crafted input and would block the server
const looksLikeSvg = (buf: Buffer): boolean => {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    return false;
  }
  let pos = text.startsWith('\uFEFF') ? 1 : 0;
  for (;;) {
    pos = skipWhitespace(text, pos);
    const head = text.slice(pos, pos + 9).toLowerCase();
    let end: number;
    if (head.startsWith('<?xml')) {
      end = text.indexOf('?>', pos + 5);
      end = end === -1 ? -1 : end + 2;
    } else if (head.startsWith('<!--')) {
      end = text.indexOf('-->', pos + 4);
      end = end === -1 ? -1 : end + 3;
    } else if (head === '<!doctype') {
      end = doctypeEnd(text, pos + 9);
    } else {
      return /^<svg[\s>/]/i.test(text.slice(pos, pos + 5));
    }
    if (end === -1) {
      return false;
    }
    pos = end;
  }
};

export const detectImageType = (buf: Buffer): ImageType | null => {
  if (buf.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return 'png';
  }
  if (
    buf.length >= 3 &&
    buf[0] === 0xff &&
    buf[1] === 0xd8 &&
    buf[2] === 0xff
  ) {
    return 'jpeg';
  }
  if (
    buf.length >= 12 &&
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'webp';
  }
  if (looksLikeSvg(buf)) {
    return 'svg';
  }
  return null;
};

export const isSafeSvg = (buf: Buffer): boolean => {
  const text = buf.toString('utf-8');
  // Character references can spell out blocked strings (&#106;avascript:)
  if (text.includes('&#')) {
    return false;
  }
  if (
    /<script|<foreignObject|\bon[a-z]+\s*=|javascript:|<!ENTITY/i.test(text)
  ) {
    return false;
  }
  // Control characters and whitespace inside a URL scheme are ignored by browsers
  // eslint-disable-next-line no-control-regex
  return !/javascript:/i.test(text.replace(/[\x00-\x20]/g, ''));
};

const writeAtomic = async (target: string, body: Buffer): Promise<void> => {
  const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
  try {
    await fs.writeFile(tmp, body);
    await fs.rename(tmp, target);
  } catch (e) {
    await fs.rm(tmp, { force: true });
    throw e;
  }
};

const removeLogoFiles = async (
  asset: LogoAsset,
  keepExt?: string
): Promise<void> => {
  await Promise.all(
    Object.values(EXTENSIONS)
      .filter((ext) => ext !== keepExt)
      .map((ext) =>
        fs.rm(path.join(brandingDir(), `${asset}.${ext}`), { force: true })
      )
  );
};

const setBranding = async (
  key: 'logoFull' | 'logoStacked' | 'icon',
  value: string | undefined
): Promise<void> => {
  const settings = getSettings();
  const branding = { ...settings.branding };
  if (value === undefined) {
    delete branding[key];
  } else {
    branding[key] = value;
  }
  settings.branding = branding;
  await settings.save();
};

export const saveLogo = async (
  asset: LogoAsset,
  body: Buffer
): Promise<string> => {
  assertLogoAsset(asset);
  const type = detectImageType(body);
  if (!type) {
    throw new BrandingError('Unsupported image type.');
  }
  if (type === 'svg' && !isSafeSvg(body)) {
    throw new BrandingError('SVG contains disallowed content.');
  }

  const ext = EXTENSIONS[type];
  await ensureDir(brandingDir());
  await writeAtomic(path.join(brandingDir(), `${asset}.${ext}`), body);
  await removeLogoFiles(asset, ext);

  const version = newVersion();
  await setBranding(LOGO_ASSETS[asset].setting, version);
  return version;
};

export const removeLogo = async (asset: LogoAsset): Promise<void> => {
  assertLogoAsset(asset);
  await removeLogoFiles(asset);
  await setBranding(LOGO_ASSETS[asset].setting, undefined);
};

export const stageIconVariant = async (
  variant: IconVariant,
  body: Buffer
): Promise<void> => {
  assertIconVariant(variant);
  const { size } = ICON_VARIANTS[variant];
  const dims = pngSize(body);
  if (!dims) {
    throw new BrandingError('Icon must be a PNG image.');
  }
  if (dims.width !== size || dims.height !== size) {
    throw new BrandingError(`Icon must be exactly ${size}x${size} pixels.`);
  }

  await ensureDir(stagingDir());
  await writeAtomic(path.join(stagingDir(), `${variant}.png`), body);
};

export const commitIcon = async (): Promise<string> => {
  const variants = Object.keys(ICON_VARIANTS) as IconVariant[];
  const missing: string[] = [];
  for (const variant of variants) {
    try {
      await fs.access(path.join(stagingDir(), `${variant}.png`));
    } catch {
      missing.push(variant);
    }
  }
  if (missing.length > 0) {
    throw new BrandingError(`Missing icon variants: ${missing.join(', ')}`);
  }

  for (const variant of variants) {
    await fs.rename(
      path.join(stagingDir(), `${variant}.png`),
      path.join(brandingDir(), `${variant}.png`)
    );
  }
  await fs.rm(stagingDir(), { recursive: true, force: true });

  const version = newVersion();
  await setBranding('icon', version);
  return version;
};

export const removeIcon = async (): Promise<void> => {
  await Promise.all([
    ...(Object.keys(ICON_VARIANTS) as IconVariant[]).map((variant) =>
      fs.rm(path.join(brandingDir(), `${variant}.png`), { force: true })
    ),
    fs.rm(stagingDir(), { recursive: true, force: true }),
  ]);
  await setBranding('icon', undefined);
};

const exists = async (file: string): Promise<boolean> => {
  try {
    await fs.access(file);
    return true;
  } catch {
    return false;
  }
};

export const resolveBrandingFile = async (
  name: string
): Promise<{
  filePath: string;
  contentType: string;
  custom: boolean;
} | null> => {
  const branding = getSettings().branding;
  let defaultFile: string;
  let customCandidates: string[];

  // File names are built from the matching constant key, never from the request
  const logo = (Object.keys(LOGO_ASSETS) as LogoAsset[]).find(
    (key) => key === name
  );
  const icon = (Object.keys(ICON_VARIANTS) as IconVariant[]).find(
    (key) => key === name
  );

  if (logo) {
    const entry = LOGO_ASSETS[logo];
    defaultFile = entry.defaultFile;
    customCandidates = branding[entry.setting]
      ? Object.values(EXTENSIONS).map((ext) => `${logo}.${ext}`)
      : [];
  } else if (icon) {
    defaultFile = ICON_VARIANTS[icon].defaultFile;
    customCandidates = branding.icon ? [`${icon}.png`] : [];
  } else {
    return null;
  }

  for (const candidate of customCandidates) {
    const filePath = path.join(brandingDir(), candidate);
    if (await exists(filePath)) {
      return {
        filePath,
        contentType: CONTENT_TYPES[path.extname(candidate).slice(1)],
        custom: true,
      };
    }
  }

  return {
    filePath: path.join(publicDir(), defaultFile),
    contentType: CONTENT_TYPES[path.extname(defaultFile).slice(1)],
    custom: false,
  };
};
