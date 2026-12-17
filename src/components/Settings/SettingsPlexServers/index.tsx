import Alert from '@app/components/Common/Alert';
import Badge from '@app/components/Common/Badge';
import Button from '@app/components/Common/Button';
import LoadingSpinner from '@app/components/Common/LoadingSpinner';
import Modal from '@app/components/Common/Modal';
import LibraryItem from '@app/components/Settings/LibraryItem';
import PlexServerModal from '@app/components/Settings/SettingsPlexServers/PlexServerModal';
import useToasts from '@app/hooks/useToasts';
import defineMessages from '@app/utils/defineMessages';
import { Transition } from '@headlessui/react';
import {
  ArrowPathIcon,
  PencilIcon,
  PlusIcon,
  TrashIcon,
} from '@heroicons/react/24/solid';
import type { AdditionalPlexServer } from '@server/lib/settings';
import axios from 'axios';
import { Fragment, useState } from 'react';
import { useIntl } from 'react-intl';
import useSWR from 'swr';

const messages = defineMessages('components.Settings.SettingsPlexServers', {
  heading: 'Additional Plex Servers',
  description:
    'Plex servers owned by other Plex accounts. Seerr scans their enabled libraries alongside your main server and links users to the server they have access to.',
  addServer: 'Add Server',
  noServers: 'No additional Plex servers have been added.',
  unnamedServer: 'Unnamed server ({address})',
  owner: 'Owner: {name}',
  ownerMissing:
    'The owner of this server no longer exists. Scanning and library sync are not possible until the server is removed or re-added.',
  enabledLibraries:
    '{enabled} of {total} {total, plural, one {library} other {libraries}} enabled',
  syncLibraries: 'Sync Libraries',
  syncing: 'Syncing…',
  edit: 'Edit',
  remove: 'Remove',
  removeTitle: 'Remove Plex Server',
  removeConfirm:
    'Are you sure you want to remove {name}? Users who were linked to this server or have it as their home server will lose those links and the home server.',
  toastRemoved: 'Plex server removed.',
  toastRemoveFailure: 'Failed to remove the Plex server.',
  toastSyncFailure: 'Failed to sync the libraries of this Plex server.',
  toastSyncNotLinked:
    'The server owner has no linked Plex account, so libraries cannot be synced.',
  toggleLibraryFailure: 'Failed to update library.',
});

type PlexServerWithOwner = AdditionalPlexServer & {
  owner: { id: number; displayName: string } | null;
};

const SettingsPlexServers = () => {
  const intl = useIntl();
  const { addToast } = useToasts();
  const {
    data,
    error,
    mutate: revalidate,
  } = useSWR<PlexServerWithOwner[]>('/api/v1/settings/plex/servers');
  const [serverModal, setServerModal] = useState<{
    open: boolean;
    server?: AdditionalPlexServer;
  }>({ open: false });
  const [removeTarget, setRemoveTarget] = useState<PlexServerWithOwner | null>(
    null
  );
  const [isRemoving, setIsRemoving] = useState(false);
  const [busyServerIds, setBusyServerIds] = useState<number[]>([]);

  const serverLabel = (server: AdditionalPlexServer) =>
    server.name ||
    intl.formatMessage(messages.unnamedServer, {
      address: `${server.ip}:${server.port}`,
    });

  const setBusy = (id: number, busy: boolean) =>
    setBusyServerIds((ids) =>
      busy ? [...ids, id] : ids.filter((current) => current !== id)
    );

  const syncLibraries = async (server: PlexServerWithOwner) => {
    setBusy(server.id, true);
    try {
      await axios.post(
        `/api/v1/settings/plex/servers/${server.id}/library/sync`
      );
    } catch (e) {
      addToast(
        intl.formatMessage(
          e?.response?.data?.message === 'PLEX_ACCOUNT_NOT_LINKED'
            ? messages.toastSyncNotLinked
            : messages.toastSyncFailure
        ),
        { autoDismiss: true, appearance: 'error' }
      );
    } finally {
      setBusy(server.id, false);
      revalidate();
    }
  };

  const toggleLibrary = async (
    server: PlexServerWithOwner,
    libraryId: string,
    enabled: boolean
  ) => {
    setBusy(server.id, true);
    try {
      await axios.put(
        `/api/v1/settings/plex/servers/${server.id}/library/${libraryId}`,
        { enabled }
      );
    } catch {
      addToast(intl.formatMessage(messages.toggleLibraryFailure), {
        autoDismiss: true,
        appearance: 'error',
      });
    } finally {
      setBusy(server.id, false);
      revalidate();
    }
  };

  const removeServer = async () => {
    if (!removeTarget) {
      return;
    }
    setIsRemoving(true);
    try {
      await axios.delete(`/api/v1/settings/plex/servers/${removeTarget.id}`);
      addToast(intl.formatMessage(messages.toastRemoved), {
        autoDismiss: true,
        appearance: 'success',
      });
    } catch {
      addToast(intl.formatMessage(messages.toastRemoveFailure), {
        autoDismiss: true,
        appearance: 'error',
      });
    } finally {
      setIsRemoving(false);
      setRemoveTarget(null);
      revalidate();
    }
  };

  return (
    <>
      <div className="mb-6 mt-10">
        <h3 className="heading">{intl.formatMessage(messages.heading)}</h3>
        <p className="description">
          {intl.formatMessage(messages.description)}
        </p>
      </div>
      {serverModal.open && (
        <PlexServerModal
          server={serverModal.server}
          onClose={() => setServerModal({ open: false })}
          onSave={() => {
            setServerModal({ open: false });
            revalidate();
          }}
        />
      )}
      <Transition
        as={Fragment}
        show={!!removeTarget}
        enter="transition-opacity ease-in-out duration-300"
        enterFrom="opacity-0"
        enterTo="opacity-100"
        leave="transition-opacity ease-in-out duration-300"
        leaveFrom="opacity-100"
        leaveTo="opacity-0"
      >
        <Modal
          title={intl.formatMessage(messages.removeTitle)}
          okText={intl.formatMessage(messages.remove)}
          okButtonType="danger"
          okDisabled={isRemoving}
          onOk={() => removeServer()}
          onCancel={() => setRemoveTarget(null)}
        >
          {removeTarget &&
            intl.formatMessage(messages.removeConfirm, {
              name: serverLabel(removeTarget),
            })}
        </Modal>
      </Transition>
      <div className="section">
        {!data && !error && <LoadingSpinner />}
        {data && data.length === 0 && (
          <p className="text-gray-400">
            {intl.formatMessage(messages.noServers)}
          </p>
        )}
        {data?.map((server) => {
          const busy = busyServerIds.includes(server.id);
          return (
            <div
              key={`plex-server-${server.id}`}
              className="mb-6 rounded-md bg-gray-800 p-4"
            >
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <h4 className="truncate text-lg font-bold text-white">
                    {serverLabel(server)}
                  </h4>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-gray-300">
                    {server.owner && (
                      <span>
                        {intl.formatMessage(messages.owner, {
                          name: server.owner.displayName,
                        })}
                      </span>
                    )}
                    <Badge>
                      {intl.formatMessage(messages.enabledLibraries, {
                        enabled: server.libraries.filter((l) => l.enabled)
                          .length,
                        total: server.libraries.length,
                      })}
                    </Badge>
                  </div>
                </div>
                <div className="flex flex-shrink-0 flex-wrap gap-2">
                  <Button
                    buttonSize="sm"
                    onClick={() => syncLibraries(server)}
                    disabled={busy}
                  >
                    <ArrowPathIcon
                      className={busy ? 'animate-spin' : ''}
                      style={{ animationDirection: 'reverse' }}
                    />
                    <span>
                      {busy
                        ? intl.formatMessage(messages.syncing)
                        : intl.formatMessage(messages.syncLibraries)}
                    </span>
                  </Button>
                  <Button
                    buttonSize="sm"
                    buttonType="warning"
                    onClick={() => setServerModal({ open: true, server })}
                  >
                    <PencilIcon />
                    <span>{intl.formatMessage(messages.edit)}</span>
                  </Button>
                  <Button
                    buttonSize="sm"
                    buttonType="danger"
                    onClick={() => setRemoveTarget(server)}
                  >
                    <TrashIcon />
                    <span>{intl.formatMessage(messages.remove)}</span>
                  </Button>
                </div>
              </div>
              {!server.owner && (
                <div className="mt-4">
                  <Alert
                    type="warning"
                    title={intl.formatMessage(messages.ownerMissing)}
                  />
                </div>
              )}
              <ul className="mt-4 grid grid-cols-1 gap-5 sm:grid-cols-2 sm:gap-6 lg:grid-cols-4">
                {server.libraries.map((library) => (
                  <LibraryItem
                    name={library.name}
                    isEnabled={library.enabled}
                    key={`plex-server-${server.id}-library-${library.id}`}
                    onToggle={() =>
                      busy
                        ? undefined
                        : toggleLibrary(server, library.id, !library.enabled)
                    }
                  />
                ))}
              </ul>
            </div>
          );
        })}
        <div className="actions">
          <div className="flex justify-end">
            <Button
              buttonType="primary"
              onClick={() => setServerModal({ open: true })}
            >
              <PlusIcon />
              <span>{intl.formatMessage(messages.addServer)}</span>
            </Button>
          </div>
        </div>
      </div>
    </>
  );
};

export default SettingsPlexServers;
