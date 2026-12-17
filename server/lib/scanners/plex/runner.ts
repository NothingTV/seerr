import { plexFullScanner, plexRecentScanner } from '@server/lib/scanners/plex';
import { PlexKeyScanner } from '@server/lib/scanners/plex/keyScanner';
import { getSettings } from '@server/lib/settings';
import logger from '@server/logger';

interface RunState {
  /** Bumped by every new or cancelled run; a run of an older generation stops. */
  generation: number;
  running: boolean;
  phase?: 'primary' | 'keys';
  keyScanner?: PlexKeyScanner;
}

const states: Record<'full' | 'recent', RunState> = {
  full: { generation: 0, running: false },
  recent: { generation: 0, running: false },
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
    // Key scans have request timeouts and end on their own. A primary scan
    // is superseded, as before: its scanner starts a new session and the old
    // one aborts itself.
    if (state.running && state.phase === 'keys') {
      return;
    }

    const generation = ++state.generation;
    const isCurrent = () => state.generation === generation;
    state.running = true;
    state.phase = 'primary';
    state.keyScanner = undefined;

    try {
      await primaryScannerOf(recentOnly).run();
      if (!isCurrent()) {
        return;
      }
      state.phase = 'keys';

      const serverIds = getSettings().plexServers.map((server) => server.id);
      for (const serverId of serverIds) {
        if (!isCurrent()) {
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
      if (isCurrent()) {
        state.running = false;
        state.phase = undefined;
        state.keyScanner = undefined;
      }
    }
  },

  /** Cancels the active scanners and releases the gate at once. */
  cancel(recentOnly: boolean): void {
    const state = stateOf(recentOnly);
    const keyScanner = state.keyScanner;

    state.generation += 1;
    state.running = false;
    state.phase = undefined;
    state.keyScanner = undefined;

    primaryScannerOf(recentOnly).cancel();
    keyScanner?.cancel();
  },

  running(recentOnly: boolean): boolean {
    return stateOf(recentOnly).running;
  },
};
