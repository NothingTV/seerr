import { plexFullScanner, plexRecentScanner } from '@server/lib/scanners/plex';
import { PlexKeyScanner } from '@server/lib/scanners/plex/keyScanner';
import { getSettings } from '@server/lib/settings';
import logger from '@server/logger';

interface RunState {
  running: boolean;
  cancelled: boolean;
  keyScanner?: PlexKeyScanner;
}

const states: Record<'full' | 'recent', RunState> = {
  full: { running: false, cancelled: false },
  recent: { running: false, cancelled: false },
};

const stateOf = (recentOnly: boolean): RunState =>
  states[recentOnly ? 'recent' : 'full'];

const primaryScannerOf = (recentOnly: boolean) =>
  recentOnly ? plexRecentScanner : plexFullScanner;

/**
 * Runs the primary Plex scan, then a key scan for each additional server, one
 * after another. A failing key scan never stops the others.
 */
export const plexScanRunner = {
  async run(recentOnly: boolean): Promise<void> {
    const state = stateOf(recentOnly);
    if (state.running) {
      return;
    }

    state.running = true;
    state.cancelled = false;

    try {
      await primaryScannerOf(recentOnly).run();

      const serverIds = getSettings().plexServers.map((server) => server.id);
      for (const serverId of serverIds) {
        if (state.cancelled) {
          break;
        }

        const keyScanner = new PlexKeyScanner(serverId, recentOnly);
        state.keyScanner = keyScanner;
        try {
          await keyScanner.run();
        } catch (e) {
          logger.error('Plex key scan failed', {
            label: 'Plex Scan',
            serverId,
            errorMessage: e.message,
          });
        }
      }
    } finally {
      state.running = false;
      state.keyScanner = undefined;
    }
  },

  cancel(recentOnly: boolean): void {
    const state = stateOf(recentOnly);
    if (state.running) {
      state.cancelled = true;
    }
    primaryScannerOf(recentOnly).cancel();
    state.keyScanner?.cancel();
  },

  running(recentOnly: boolean): boolean {
    return stateOf(recentOnly).running;
  },
};
