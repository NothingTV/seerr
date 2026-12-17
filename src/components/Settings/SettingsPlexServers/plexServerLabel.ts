import defineMessages from '@app/utils/defineMessages';
import type { IntlShape } from 'react-intl';

const messages = defineMessages('components.Settings.SettingsPlexServers', {
  unnamedServer: 'Unnamed server ({address})',
  primaryServer: 'Primary server',
});

/** Display name of an additional Plex server; falls back to ip:port. */
const plexServerLabel = (
  intl: IntlShape,
  server: { name?: string; ip: string; port: number }
) =>
  server.name ||
  intl.formatMessage(messages.unnamedServer, {
    address: `${server.ip}:${server.port}`,
  });

/** Display name of the primary Plex server. */
export const primaryPlexServerLabel = (intl: IntlShape, name?: string) =>
  name || intl.formatMessage(messages.primaryServer);

export default plexServerLabel;
