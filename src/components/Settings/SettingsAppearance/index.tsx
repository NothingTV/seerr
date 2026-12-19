import Button from '@app/components/Common/Button';
import useToasts from '@app/hooks/useToasts';
import globalMessages from '@app/i18n/globalMessages';
import { IconSourceError, renderIconVariants } from '@app/utils/brandingIcons';
import defineMessages from '@app/utils/defineMessages';
import {
  ArrowDownOnSquareIcon,
  ArrowPathIcon,
  ArrowUpTrayIcon,
} from '@heroicons/react/24/outline';
import { InformationCircleIcon } from '@heroicons/react/24/solid';
import type { IconVariant } from '@server/lib/branding/constants';
import {
  ANNOUNCEMENT_MAX_LENGTH,
  DEFAULT_ACCENT_COLOR,
  DEFAULT_GRADIENT_END_COLOR,
  ICON_VARIANTS,
} from '@server/lib/branding/constants';
import { isHexColor } from '@server/lib/branding/palette';
import { brandingUrl } from '@server/lib/branding/url';
import type { BrandingSettings } from '@server/lib/settings';
import axios from 'axios';
import { useRef, useState } from 'react';
import { useIntl } from 'react-intl';
import ReactMarkdown from 'react-markdown';
import useSWR, { mutate } from 'swr';

const messages = defineMessages('components.Settings.SettingsAppearance', {
  logosAndIcon: 'Logos & Icon',
  logosAndIconDescription:
    'Replace the logos and the app icon. Without a custom file, the default is used.',
  logoFull: 'Logo (wide)',
  logoFullTip: 'Shown in the sidebar and on the login page.',
  logoStacked: 'Logo (stacked)',
  logoStackedTip: 'Shown on the setup and password reset pages.',
  icon: 'App icon',
  iconTip:
    'Square PNG, JPG, WebP or SVG, at least 512 x 512 px. All favicon and app icon sizes are generated from it.',
  upload: 'Upload',
  restoreDefault: 'Restore default',
  restoreDefaults: 'Restore defaults',
  colours: 'Colours',
  coloursDescription:
    'Choose the accent colour and the end colour of the gradient.',
  accentColor: 'Accent colour',
  gradientEndColor: 'Gradient end colour',
  invalidColor: 'Enter a colour like #4f46e5.',
  preview: 'Preview',
  previewButton: 'Sample button',
  announcement: 'Announcement',
  announcementDescription:
    'Show a message above every page for signed-in users. Leave it empty to hide it. Basic Markdown (bold, italic, links) is supported.',
  announcementMessage: 'Message',
  announcementCounter: '{count}/{max}',
  toastLogoSuccess: 'Logo updated successfully!',
  toastLogoFailure: 'Something went wrong while updating the logo.',
  toastLogoRestored: 'Logo restored to the default.',
  toastIconSuccess: 'App icon updated successfully!',
  toastIconFailure: 'Something went wrong while updating the app icon.',
  toastIconRestored: 'App icon restored to the default.',
  iconUnreadable: 'The image could not be read.',
  iconNotSquare: 'The image must be square.',
  iconTooSmall: 'The image must be at least 512 x 512 px.',
  toastColorsSuccess: 'Colours saved successfully!',
  toastColorsFailure: 'Something went wrong while saving the colours.',
  toastColorsRestored: 'Colours restored to the defaults.',
  toastAnnouncementSuccess: 'Announcement saved successfully!',
  toastAnnouncementFailure:
    'Something went wrong while saving the announcement.',
});

const LOGO_ACCEPT = 'image/png,image/jpeg,image/webp,image/svg+xml';

const mimeFor = (file: File): string =>
  file.type || (/\.svg$/i.test(file.name) ? 'image/svg+xml' : '');

const errorMessage = (e: unknown, fallback: string): string => {
  if (axios.isAxiosError(e)) {
    const message = (e.response?.data as { message?: string } | undefined)
      ?.message;
    if (message) {
      return message;
    }
  }
  return fallback;
};

const refreshBranding = () => mutate('/api/v1/settings/public');

type AssetRowProps = {
  label: string;
  tip: string;
  src: string;
  isSet: boolean;
  busy: boolean;
  wide?: boolean;
  onFile: (file: File) => void;
  onRestore: () => void;
};

const AssetRow = ({
  label,
  tip,
  src,
  isSet,
  busy,
  wide,
  onFile,
  onRestore,
}: AssetRowProps) => {
  const intl = useIntl();
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <div className="form-row">
      <span className="text-label">
        {label}
        <span className="label-tip">{tip}</span>
      </span>
      <div className="form-input-area">
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex h-24 items-center justify-center rounded-md bg-gray-900 p-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={src}
              alt={label}
              className={wide ? 'max-h-20 max-w-[16rem]' : 'h-20 w-20'}
            />
          </div>
          <input
            ref={inputRef}
            type="file"
            accept={LOGO_ACCEPT}
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) {
                onFile(file);
              }
            }}
          />
          <Button
            buttonType="primary"
            type="button"
            disabled={busy}
            onClick={() => inputRef.current?.click()}
          >
            <ArrowUpTrayIcon />
            <span>{intl.formatMessage(messages.upload)}</span>
          </Button>
          {isSet && (
            <Button
              buttonType="default"
              type="button"
              disabled={busy}
              onClick={onRestore}
            >
              <ArrowPathIcon />
              <span>{intl.formatMessage(messages.restoreDefault)}</span>
            </Button>
          )}
        </div>
      </div>
    </div>
  );
};

type ColorInputProps = {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
};

const ColorInput = ({ id, label, value, onChange }: ColorInputProps) => {
  const intl = useIntl();
  const valid = isHexColor(value);

  return (
    <div className="form-row">
      <label htmlFor={id} className="text-label">
        {label}
      </label>
      <div className="form-input-area">
        <div className="flex items-center gap-3">
          <input
            type="color"
            aria-label={label}
            value={valid ? value.toLowerCase() : '#000000'}
            onChange={(e) => onChange(e.target.value)}
            className="h-10 w-14 cursor-pointer rounded-md border border-gray-500 bg-gray-700 p-1"
          />
          <input
            id={id}
            type="text"
            value={value}
            maxLength={7}
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => onChange(e.target.value)}
            className="!w-32"
          />
        </div>
        {!valid && (
          <div className="error">
            {intl.formatMessage(messages.invalidColor)}
          </div>
        )}
      </div>
    </div>
  );
};

const SettingsAppearance = () => {
  const intl = useIntl();
  const { addToast } = useToasts();
  const { data: branding, mutate: revalidateBranding } =
    useSWR<BrandingSettings>('/api/v1/settings/branding');
  const { data: announcement } = useSWR<{ message: string }>(
    '/api/v1/settings/announcement'
  );

  const [busy, setBusy] = useState(false);
  const [accentDraft, setAccentDraft] = useState<string>();
  const [gradientDraft, setGradientDraft] = useState<string>();
  const [messageDraft, setMessageDraft] = useState<string>();

  const accent = accentDraft ?? branding?.accentColor ?? DEFAULT_ACCENT_COLOR;
  const gradientEnd =
    gradientDraft ?? branding?.gradientEndColor ?? DEFAULT_GRADIENT_END_COLOR;
  const message = messageDraft ?? announcement?.message ?? '';
  const colorsValid = isHexColor(accent) && isHexColor(gradientEnd);

  const toast = (text: string, appearance: 'success' | 'error') =>
    addToast(text, { autoDismiss: true, appearance });

  const run = async (
    action: () => Promise<void>,
    success: string,
    failure: string
  ) => {
    setBusy(true);
    try {
      await action();
      await Promise.all([revalidateBranding(), refreshBranding()]);
      toast(success, 'success');
      return true;
    } catch (e) {
      toast(errorMessage(e, failure), 'error');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const uploadLogo = (asset: 'logo-full' | 'logo-stacked') => (file: File) =>
    run(
      async () => {
        await axios.put(`/api/v1/settings/branding/${asset}`, file, {
          headers: { 'Content-Type': mimeFor(file) },
        });
      },
      intl.formatMessage(messages.toastLogoSuccess),
      intl.formatMessage(messages.toastLogoFailure)
    );

  const restoreAsset =
    (asset: 'logo-full' | 'logo-stacked' | 'icon', success: string) => () =>
      run(
        async () => {
          await axios.delete(`/api/v1/settings/branding/${asset}`);
        },
        success,
        intl.formatMessage(
          asset === 'icon'
            ? messages.toastIconFailure
            : messages.toastLogoFailure
        )
      );

  const uploadIcon = async (file: File) => {
    setBusy(true);
    try {
      let variants: Record<IconVariant, Blob>;
      try {
        variants = await renderIconVariants(file);
      } catch (e) {
        if (e instanceof IconSourceError) {
          toast(
            intl.formatMessage(
              e.code === 'notSquare'
                ? messages.iconNotSquare
                : e.code === 'tooSmall'
                  ? messages.iconTooSmall
                  : messages.iconUnreadable
            ),
            'error'
          );
          return;
        }
        throw e;
      }
      for (const variant of Object.keys(ICON_VARIANTS) as IconVariant[]) {
        await axios.put(
          `/api/v1/settings/branding/icon/${variant}`,
          variants[variant],
          { headers: { 'Content-Type': 'image/png' } }
        );
      }
      await axios.post('/api/v1/settings/branding/icon');
      await Promise.all([revalidateBranding(), refreshBranding()]);
      toast(intl.formatMessage(messages.toastIconSuccess), 'success');
    } catch (e) {
      toast(
        errorMessage(e, intl.formatMessage(messages.toastIconFailure)),
        'error'
      );
    } finally {
      setBusy(false);
    }
  };

  const saveColors = async (values: {
    accentColor: string | null;
    gradientEndColor: string | null;
  }) => {
    const ok = await run(
      async () => {
        await axios.post('/api/v1/settings/branding', values);
      },
      intl.formatMessage(
        values.accentColor === null && values.gradientEndColor === null
          ? messages.toastColorsRestored
          : messages.toastColorsSuccess
      ),
      intl.formatMessage(messages.toastColorsFailure)
    );
    if (ok) {
      setAccentDraft(undefined);
      setGradientDraft(undefined);
    }
  };

  const saveAnnouncement = async () => {
    setBusy(true);
    try {
      await axios.post('/api/v1/settings/announcement', { message });
      setMessageDraft(undefined);
      await Promise.all([
        mutate('/api/v1/settings/announcement'),
        mutate('/api/v1/announcement'),
      ]);
      toast(intl.formatMessage(messages.toastAnnouncementSuccess), 'success');
    } catch (e) {
      toast(
        errorMessage(e, intl.formatMessage(messages.toastAnnouncementFailure)),
        'error'
      );
    } finally {
      setBusy(false);
    }
  };

  const previewText = message.trim();

  return (
    <>
      <div className="mb-6">
        <h3 className="heading">{intl.formatMessage(messages.logosAndIcon)}</h3>
        <p className="description">
          {intl.formatMessage(messages.logosAndIconDescription)}
        </p>
      </div>
      <div className="section">
        <AssetRow
          label={intl.formatMessage(messages.logoFull)}
          tip={intl.formatMessage(messages.logoFullTip)}
          src={brandingUrl('logo-full', branding)}
          isSet={!!branding?.logoFull}
          busy={busy}
          wide
          onFile={uploadLogo('logo-full')}
          onRestore={restoreAsset(
            'logo-full',
            intl.formatMessage(messages.toastLogoRestored)
          )}
        />
        <AssetRow
          label={intl.formatMessage(messages.logoStacked)}
          tip={intl.formatMessage(messages.logoStackedTip)}
          src={brandingUrl('logo-stacked', branding)}
          isSet={!!branding?.logoStacked}
          busy={busy}
          onFile={uploadLogo('logo-stacked')}
          onRestore={restoreAsset(
            'logo-stacked',
            intl.formatMessage(messages.toastLogoRestored)
          )}
        />
        <AssetRow
          label={intl.formatMessage(messages.icon)}
          tip={intl.formatMessage(messages.iconTip)}
          src={brandingUrl('icon-192', branding)}
          isSet={!!branding?.icon}
          busy={busy}
          onFile={uploadIcon}
          onRestore={restoreAsset(
            'icon',
            intl.formatMessage(messages.toastIconRestored)
          )}
        />
      </div>

      <div className="mb-6 mt-10">
        <h3 className="heading">{intl.formatMessage(messages.colours)}</h3>
        <p className="description">
          {intl.formatMessage(messages.coloursDescription)}
        </p>
      </div>
      <form
        className="section"
        onSubmit={(e) => {
          e.preventDefault();
          saveColors({ accentColor: accent, gradientEndColor: gradientEnd });
        }}
      >
        <ColorInput
          id="accentColor"
          label={intl.formatMessage(messages.accentColor)}
          value={accent}
          onChange={setAccentDraft}
        />
        <ColorInput
          id="gradientEndColor"
          label={intl.formatMessage(messages.gradientEndColor)}
          value={gradientEnd}
          onChange={setGradientDraft}
        />
        <div className="form-row">
          <span className="text-label">
            {intl.formatMessage(messages.preview)}
          </span>
          <div className="form-input-area space-y-3">
            <button
              type="button"
              tabIndex={-1}
              className="rounded-md px-4 py-2 text-sm font-medium text-white"
              style={{
                backgroundColor: isHexColor(accent)
                  ? accent
                  : DEFAULT_ACCENT_COLOR,
              }}
            >
              {intl.formatMessage(messages.previewButton)}
            </button>
            <div
              className="h-4 w-full max-w-md rounded-md"
              style={{
                backgroundImage: `linear-gradient(to right, ${
                  isHexColor(accent) ? accent : DEFAULT_ACCENT_COLOR
                }, ${
                  isHexColor(gradientEnd)
                    ? gradientEnd
                    : DEFAULT_GRADIENT_END_COLOR
                })`,
              }}
            />
          </div>
        </div>
        <div className="actions">
          <div className="flex justify-end">
            <span className="ml-3 inline-flex rounded-md shadow-sm">
              <Button
                buttonType="default"
                type="button"
                disabled={busy}
                onClick={() =>
                  saveColors({ accentColor: null, gradientEndColor: null })
                }
              >
                <ArrowPathIcon />
                <span>{intl.formatMessage(messages.restoreDefaults)}</span>
              </Button>
            </span>
            <span className="ml-3 inline-flex rounded-md shadow-sm">
              <Button
                buttonType="primary"
                type="submit"
                disabled={busy || !colorsValid}
              >
                <ArrowDownOnSquareIcon />
                <span>
                  {busy
                    ? intl.formatMessage(globalMessages.saving)
                    : intl.formatMessage(globalMessages.save)}
                </span>
              </Button>
            </span>
          </div>
        </div>
      </form>

      <div className="mb-6 mt-10">
        <h3 className="heading">{intl.formatMessage(messages.announcement)}</h3>
        <p className="description">
          {intl.formatMessage(messages.announcementDescription)}
        </p>
      </div>
      <form
        className="section"
        onSubmit={(e) => {
          e.preventDefault();
          saveAnnouncement();
        }}
      >
        <div className="form-row">
          <label htmlFor="announcementMessage" className="text-label">
            {intl.formatMessage(messages.announcementMessage)}
          </label>
          <div className="form-input-area">
            <textarea
              id="announcementMessage"
              rows={4}
              value={message}
              maxLength={ANNOUNCEMENT_MAX_LENGTH}
              onChange={(e) => setMessageDraft(e.target.value)}
            />
            <div className="mt-1 text-right text-xs text-gray-400">
              {intl.formatMessage(messages.announcementCounter, {
                count: message.length,
                max: ANNOUNCEMENT_MAX_LENGTH,
              })}
            </div>
          </div>
        </div>
        {previewText && (
          <div className="form-row">
            <span className="text-label">
              {intl.formatMessage(messages.preview)}
            </span>
            <div className="form-input-area">
              <AnnouncementPreview message={previewText} />
            </div>
          </div>
        )}
        <div className="actions">
          <div className="flex justify-end">
            <span className="ml-3 inline-flex rounded-md shadow-sm">
              <Button buttonType="primary" type="submit" disabled={busy}>
                <ArrowDownOnSquareIcon />
                <span>
                  {busy
                    ? intl.formatMessage(globalMessages.saving)
                    : intl.formatMessage(globalMessages.save)}
                </span>
              </Button>
            </span>
          </div>
        </div>
      </form>
    </>
  );
};

// Same look as the live banner (src/components/Layout/Announcement).
const AnnouncementPreview = ({ message }: { message: string }) => (
  <div className="flex w-full items-start space-x-3 rounded-md border border-indigo-500 bg-indigo-500/20 p-4 text-gray-100">
    <InformationCircleIcon className="mt-0.5 h-5 w-5 flex-shrink-0" />
    <div className="min-w-0 flex-1 whitespace-pre-line break-words">
      <ReactMarkdown
        allowedElements={['p', 'a', 'strong', 'em']}
        unwrapDisallowed
        skipHtml
      >
        {message}
      </ReactMarkdown>
    </div>
  </div>
);

export default SettingsAppearance;
