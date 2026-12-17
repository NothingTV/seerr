import Alert from '@app/components/Common/Alert';
import LoadingSpinner from '@app/components/Common/LoadingSpinner';
import Modal from '@app/components/Common/Modal';
import useToasts from '@app/hooks/useToasts';
import globalMessages from '@app/i18n/globalMessages';
import defineMessages from '@app/utils/defineMessages';
import { Transition } from '@headlessui/react';
import type { PlexDevice } from '@server/interfaces/api/plexInterfaces';
import type { AdditionalPlexServer } from '@server/lib/settings';
import axios from 'axios';
import { Field, Formik } from 'formik';
import { orderBy } from 'lodash';
import Link from 'next/link';
import { useMemo } from 'react';
import { useIntl } from 'react-intl';
import useSWR from 'swr';
import * as Yup from 'yup';

const messages = defineMessages('components.Settings.PlexServerModal', {
  createServer: 'Add Plex Server',
  editServer: 'Edit Plex Server',
  add: 'Add Server',
  serverpreset: 'Server',
  serverpresetLoading: 'Retrieving servers…',
  serverpresetManual: 'Manual configuration',
  serverLocal: 'local',
  serverRemote: 'remote',
  serverSecure: 'secure',
  hostname: 'Hostname or IP Address',
  port: 'Port',
  enablessl: 'Use SSL',
  webAppUrl: 'Web App URL',
  webAppUrlTip:
    'Optionally direct users to the web app on this server instead of https://app.plex.tv/desktop',
  validationHostnameRequired: 'You must provide a valid hostname or IP address',
  validationPortRequired: 'You must provide a valid port number',
  validationUrl: 'You must provide a valid URL',
  accountNotLinked:
    'Additional Plex servers are accessed with your own Plex account. <LinkedAccountsLink>Link your Plex account</LinkedAccountsLink> in your profile first, then come back to add a server.',
  devicesFailure: 'Failed to retrieve your Plex servers.',
  toastAddSuccess: 'Plex server added successfully!',
  toastEditSuccess: 'Plex server saved successfully!',
  toastFailure: 'Failed to connect to the Plex server.',
  toastAlreadyExists: 'This server is already registered.',
  toastOwnerNotLinked:
    "Unable to connect with the owner's Plex account: the owner no longer exists or has not linked a Plex account.",
});

interface PlexServerModalProps {
  server?: AdditionalPlexServer;
  onClose: () => void;
  onSave: () => void;
}

const PlexServerModal = ({ server, onClose, onSave }: PlexServerModalProps) => {
  const intl = useIntl();
  const { addToast } = useToasts();
  const isEdit = !!server;

  // Presets come from the admin's own Plex account; only needed when adding.
  const { data: devices, error: devicesError } = useSWR<PlexDevice[]>(
    isEdit ? null : '/api/v1/settings/plex/servers/devices',
    { revalidateOnFocus: false, shouldRetryOnError: false }
  );

  const accountNotLinked =
    devicesError?.response?.data?.message === 'PLEX_ACCOUNT_NOT_LINKED';

  const presets = useMemo(() => {
    const result: {
      name: string;
      ssl: boolean;
      address: string;
      port: number;
      local: boolean;
      status: boolean;
      message?: string;
    }[] = [];
    devices?.forEach((dev) =>
      dev.connection.forEach((conn) =>
        result.push({
          name: dev.name,
          ssl: conn.protocol === 'https',
          address: conn.address,
          port: conn.port,
          local: conn.local,
          status: conn.status === 200,
          message: conn.message,
        })
      )
    );
    return orderBy(result, ['status', 'ssl'], ['desc', 'desc']);
  }, [devices]);

  const ServerSchema = Yup.object().shape({
    hostname: Yup.string()
      .nullable()
      .required(intl.formatMessage(messages.validationHostnameRequired)),
    port: Yup.number()
      .typeError(intl.formatMessage(messages.validationPortRequired))
      .integer(intl.formatMessage(messages.validationPortRequired))
      .nullable()
      .required(intl.formatMessage(messages.validationPortRequired)),
    webAppUrl: Yup.string()
      .nullable()
      .url(intl.formatMessage(messages.validationUrl)),
  });

  return (
    <Transition
      as="div"
      appear
      show
      enter="transition-opacity ease-in-out duration-300"
      enterFrom="opacity-0"
      enterTo="opacity-100"
      leave="transition-opacity ease-in-out duration-300"
      leaveFrom="opacity-100"
      leaveTo="opacity-0"
    >
      <Formik
        initialValues={{
          hostname: server?.ip ?? '',
          port: server?.port ?? 32400,
          useSsl: server?.useSsl ?? false,
          webAppUrl: server?.webAppUrl ?? '',
        }}
        validationSchema={ServerSchema}
        validateOnMount
        onSubmit={async (values) => {
          // PUT clears webAppUrl when omitted, so always send the current value.
          const body = {
            ip: values.hostname,
            port: Number(values.port),
            useSsl: values.useSsl,
            webAppUrl: values.webAppUrl || undefined,
          };
          try {
            if (server) {
              await axios.put(
                `/api/v1/settings/plex/servers/${server.id}`,
                body
              );
            } else {
              await axios.post('/api/v1/settings/plex/servers', body);
            }
            addToast(
              intl.formatMessage(
                isEdit ? messages.toastEditSuccess : messages.toastAddSuccess
              ),
              { autoDismiss: true, appearance: 'success' }
            );
            onSave();
          } catch (e) {
            addToast(
              intl.formatMessage(
                e?.response?.status === 409
                  ? messages.toastAlreadyExists
                  : isEdit &&
                      e?.response?.data?.message === 'PLEX_ACCOUNT_NOT_LINKED'
                    ? messages.toastOwnerNotLinked
                    : messages.toastFailure
              ),
              { autoDismiss: true, appearance: 'error' }
            );
          }
        }}
      >
        {({
          errors,
          touched,
          values,
          handleSubmit,
          setFieldValue,
          setValues,
          isSubmitting,
          isValid,
        }) => (
          <Modal
            onCancel={onClose}
            okButtonType="primary"
            okText={
              isSubmitting
                ? intl.formatMessage(globalMessages.saving)
                : isEdit
                  ? intl.formatMessage(globalMessages.save)
                  : intl.formatMessage(messages.add)
            }
            okDisabled={isSubmitting || !isValid}
            onOk={accountNotLinked ? undefined : () => handleSubmit()}
            title={intl.formatMessage(
              isEdit ? messages.editServer : messages.createServer
            )}
          >
            {accountNotLinked ? (
              <Alert
                type="warning"
                title={intl.formatMessage(messages.accountNotLinked, {
                  LinkedAccountsLink: (msg: React.ReactNode) => (
                    <Link
                      href="/profile/settings/linked-accounts"
                      className="text-white transition duration-300 hover:underline"
                    >
                      {msg}
                    </Link>
                  ),
                })}
              />
            ) : (
              <div className="mb-6">
                {!isEdit && devicesError && (
                  <div className="mb-4">
                    <Alert
                      type="error"
                      title={intl.formatMessage(messages.devicesFailure)}
                    />
                  </div>
                )}
                {!isEdit && (
                  <div className="form-row">
                    <label htmlFor="preset" className="text-label">
                      {intl.formatMessage(messages.serverpreset)}
                    </label>
                    <div className="form-input-area">
                      <div className="form-input-field">
                        <select
                          id="preset"
                          name="preset"
                          disabled={!devices}
                          defaultValue="manual"
                          onChange={(e) => {
                            const preset = presets[Number(e.target.value)];
                            if (preset) {
                              setValues({
                                ...values,
                                hostname: preset.address,
                                port: preset.port,
                                useSsl: preset.ssl,
                              });
                            }
                          }}
                        >
                          <option value="manual">
                            {devices || devicesError
                              ? intl.formatMessage(messages.serverpresetManual)
                              : intl.formatMessage(
                                  messages.serverpresetLoading
                                )}
                          </option>
                          {presets.map((preset, index) => (
                            <option
                              key={`preset-server-${index}`}
                              value={index}
                              disabled={!preset.status}
                            >
                              {`${preset.name} (${preset.address}) [${
                                preset.local
                                  ? intl.formatMessage(messages.serverLocal)
                                  : intl.formatMessage(messages.serverRemote)
                              }]${
                                preset.ssl
                                  ? ` [${intl.formatMessage(
                                      messages.serverSecure
                                    )}]`
                                  : ''
                              }${preset.status ? '' : ` (${preset.message})`}`}
                            </option>
                          ))}
                        </select>
                        {!devices && !devicesError && <LoadingSpinner />}
                      </div>
                    </div>
                  </div>
                )}
                <div className="form-row">
                  <label htmlFor="hostname" className="text-label">
                    {intl.formatMessage(messages.hostname)}
                    <span className="label-required">*</span>
                  </label>
                  <div className="form-input-area">
                    <div className="form-input-field">
                      <span className="inline-flex cursor-default items-center rounded-l-md border border-r-0 border-gray-500 bg-gray-800 px-3 text-gray-100 sm:text-sm">
                        {values.useSsl ? 'https://' : 'http://'}
                      </span>
                      <Field
                        type="text"
                        inputMode="url"
                        id="hostname"
                        name="hostname"
                        className="rounded-r-only"
                      />
                    </div>
                    {errors.hostname &&
                      touched.hostname &&
                      typeof errors.hostname === 'string' && (
                        <div className="error">{errors.hostname}</div>
                      )}
                  </div>
                </div>
                <div className="form-row">
                  <label htmlFor="port" className="text-label">
                    {intl.formatMessage(messages.port)}
                    <span className="label-required">*</span>
                  </label>
                  <div className="form-input-area">
                    <Field
                      type="text"
                      inputMode="numeric"
                      id="port"
                      name="port"
                      className="short"
                    />
                    {errors.port &&
                      touched.port &&
                      typeof errors.port === 'string' && (
                        <div className="error">{errors.port}</div>
                      )}
                  </div>
                </div>
                <div className="form-row">
                  <label htmlFor="useSsl" className="checkbox-label">
                    {intl.formatMessage(messages.enablessl)}
                  </label>
                  <div className="form-input-area">
                    <Field
                      type="checkbox"
                      id="useSsl"
                      name="useSsl"
                      onChange={() => setFieldValue('useSsl', !values.useSsl)}
                    />
                  </div>
                </div>
                <div className="form-row">
                  <label htmlFor="webAppUrl" className="text-label">
                    {intl.formatMessage(messages.webAppUrl)}
                    <span className="label-tip">
                      {intl.formatMessage(messages.webAppUrlTip)}
                    </span>
                  </label>
                  <div className="form-input-area">
                    <div className="form-input-field">
                      <Field
                        type="text"
                        inputMode="url"
                        id="webAppUrl"
                        name="webAppUrl"
                        placeholder="https://your-server-fqdn.com/web/index.html"
                      />
                    </div>
                    {errors.webAppUrl &&
                      touched.webAppUrl &&
                      typeof errors.webAppUrl === 'string' && (
                        <div className="error">{errors.webAppUrl}</div>
                      )}
                  </div>
                </div>
              </div>
            )}
          </Modal>
        )}
      </Formik>
    </Transition>
  );
};

export default PlexServerModal;
