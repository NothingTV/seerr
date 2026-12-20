import useSettings from '@app/hooks/useSettings';
import { paletteCss } from '@server/lib/branding/palette';
import Head from 'next/head';

// Values are validated hex colours turned into numbers, so the CSS is safe.
const BrandingStyle = () => {
  const { currentSettings } = useSettings();
  const css = paletteCss(currentSettings.branding ?? {});

  if (!css) {
    return null;
  }

  return (
    <Head>
      <style key="branding-colors" dangerouslySetInnerHTML={{ __html: css }} />
    </Head>
  );
};

export default BrandingStyle;
