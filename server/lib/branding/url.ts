import type { BrandingSettings } from '@server/lib/settings';
import type { BrandingFileName } from './constants';

export const brandingUrl = (
  name: BrandingFileName,
  branding?: BrandingSettings
): string => {
  const version =
    name === 'logo-full'
      ? branding?.logoFull
      : name === 'logo-stacked'
        ? branding?.logoStacked
        : branding?.icon;

  return version
    ? `/branding/${name}?v=${encodeURIComponent(version)}`
    : `/branding/${name}`;
};
