import Button from '@app/components/Common/Button';
import SensitiveInput from '@app/components/Common/SensitiveInput';
import useToasts from '@app/hooks/useToasts';
import globalMessages from '@app/i18n/globalMessages';
import defineMessages from '@app/utils/defineMessages';
import { isValidURL } from '@app/utils/urlValidationHelper';
import { ArrowDownOnSquareIcon } from '@heroicons/react/24/outline';
import type { TracearrSettings } from '@server/lib/settings';
import axios from 'axios';
import { Field, Formik } from 'formik';
import { useIntl } from 'react-intl';
import useSWR from 'swr';
import * as Yup from 'yup';

const messages = defineMessages('components.Settings', {
  tracearrSettings: 'Tracearr Settings',
  tracearrSettingsDescription:
    'Optionally configure Tracearr. When it is set up, Seerr reads watch data from Tracearr instead of Tautulli, combined across all Plex servers.',
  tracearrUrl: 'URL',
  tracearrApiKey: 'API Key',
  externalUrl: 'External URL',
  validationApiKey: 'You must provide an API key',
  validationUrl: 'You must provide a valid URL',
  validationUrlTrailingSlash: 'URL must not end in a trailing slash',
  toastTracearrSettingsSuccess: 'Tracearr settings saved successfully!',
  toastTracearrConnectFailure:
    'Unable to connect to Tracearr. Check the URL and the API key.',
  toastTracearrSettingsFailure:
    'Something went wrong while saving Tracearr settings.',
});

const SettingsTracearr = () => {
  const intl = useIntl();
  const { addToast } = useToasts();
  const { data, mutate: revalidate } = useSWR<TracearrSettings>(
    '/api/v1/settings/tracearr'
  );

  const urlTests = (schema: Yup.StringSchema<string | undefined>) =>
    schema
      .test('valid-url', intl.formatMessage(messages.validationUrl), isValidURL)
      .test(
        'no-trailing-slash',
        intl.formatMessage(messages.validationUrlTrailingSlash),
        (value) => !value || !value.endsWith('/')
      );

  const TracearrSettingsSchema = Yup.object().shape({
    url: urlTests(Yup.string()),
    apiKey: Yup.string().when('url', {
      is: (url: string) => !!url,
      then: (schema) =>
        schema
          .nullable()
          .required(intl.formatMessage(messages.validationApiKey)),
      otherwise: (schema) => schema.nullable(),
    }),
    externalUrl: urlTests(Yup.string()),
  });

  return (
    <>
      <div className="mb-6 mt-10">
        <h3 className="heading">
          {intl.formatMessage(messages.tracearrSettings)}
        </h3>
        <p className="description">
          {intl.formatMessage(messages.tracearrSettingsDescription)}
        </p>
      </div>
      <Formik
        initialValues={{
          url: data?.url,
          apiKey: data?.apiKey,
          externalUrl: data?.externalUrl,
        }}
        enableReinitialize
        validationSchema={TracearrSettingsSchema}
        onSubmit={async (values) => {
          try {
            await axios.post('/api/v1/settings/tracearr', {
              url: values.url,
              apiKey: values.apiKey,
              externalUrl: values.externalUrl,
            } as TracearrSettings);

            addToast(
              intl.formatMessage(messages.toastTracearrSettingsSuccess),
              {
                autoDismiss: true,
                appearance: 'success',
              }
            );
          } catch (e) {
            const status = axios.isAxiosError(e)
              ? e.response?.status
              : undefined;
            const serverMessage =
              status === 400
                ? (e as { response: { data?: { message?: string } } }).response
                    .data?.message
                : status === 500
                  ? intl.formatMessage(messages.toastTracearrConnectFailure)
                  : undefined;
            addToast(
              serverMessage ??
                intl.formatMessage(messages.toastTracearrSettingsFailure),
              {
                autoDismiss: true,
                appearance: 'error',
              }
            );
          } finally {
            revalidate();
          }
        }}
      >
        {({ errors, touched, handleSubmit, isSubmitting, isValid }) => (
          <form className="section" onSubmit={handleSubmit}>
            <div className="form-row">
              <label htmlFor="tracearrUrl" className="text-label">
                {intl.formatMessage(messages.tracearrUrl)}
              </label>
              <div className="form-input-area">
                <div className="form-input-field">
                  <Field
                    type="text"
                    inputMode="url"
                    id="tracearrUrl"
                    name="url"
                    autoComplete="off"
                    data-form-type="other"
                    data-1pignore="true"
                    data-lpignore="true"
                    data-bwignore="true"
                  />
                </div>
                {errors.url && touched.url && (
                  <div className="error">{errors.url}</div>
                )}
              </div>
            </div>
            <div className="form-row">
              <label htmlFor="tracearrApiKey" className="text-label">
                {intl.formatMessage(messages.tracearrApiKey)}
              </label>
              <div className="form-input-area">
                <div className="form-input-field">
                  <SensitiveInput
                    as="field"
                    id="tracearrApiKey"
                    name="apiKey"
                  />
                </div>
                {errors.apiKey &&
                  touched.apiKey &&
                  typeof errors.apiKey === 'string' && (
                    <div className="error">{errors.apiKey}</div>
                  )}
              </div>
            </div>
            <div className="form-row">
              <label htmlFor="tracearrExternalUrl" className="text-label">
                {intl.formatMessage(messages.externalUrl)}
              </label>
              <div className="form-input-area">
                <div className="form-input-field">
                  <Field
                    type="text"
                    inputMode="url"
                    id="tracearrExternalUrl"
                    name="externalUrl"
                    autoComplete="off"
                    data-form-type="other"
                    data-1pignore="true"
                    data-lpignore="true"
                    data-bwignore="true"
                  />
                </div>
                {errors.externalUrl && touched.externalUrl && (
                  <div className="error">{errors.externalUrl}</div>
                )}
              </div>
            </div>
            <div className="actions">
              <div className="flex justify-end">
                <span className="ml-3 inline-flex rounded-md shadow-sm">
                  <Button
                    buttonType="primary"
                    type="submit"
                    disabled={isSubmitting || !isValid}
                  >
                    <ArrowDownOnSquareIcon />
                    <span>
                      {isSubmitting
                        ? intl.formatMessage(globalMessages.saving)
                        : intl.formatMessage(globalMessages.save)}
                    </span>
                  </Button>
                </span>
              </div>
            </div>
          </form>
        )}
      </Formik>
    </>
  );
};

export default SettingsTracearr;
