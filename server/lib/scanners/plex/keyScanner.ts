import { MediaType } from '@server/constants/media';
import { getRepository } from '@server/datasource';
import Media from '@server/entity/Media';
import {
  getAdditionalPlexServer,
  loadAdditionalServerOwner,
} from '@server/lib/plexServers';
import type { ProcessableSeason } from '@server/lib/scanners/baseScanner';
import type { PlexScanSource } from '@server/lib/scanners/plex';
import { PlexScanner } from '@server/lib/scanners/plex';
import { getSettings } from '@server/lib/settings';

interface ServerKey {
  ratingKey: string;
  is4k: boolean;
}

/**
 * Scans an additional Plex server with the title detection of PlexScanner,
 * but only records the server's rating keys on media rows that already
 * exist. Creates no rows and changes no status, season or primary key.
 */
export class PlexKeyScanner extends PlexScanner {
  private readonly serverId: number;
  private readonly foundMediaIds = new Set<number>();

  public constructor(serverId: number, isRecentOnly: boolean) {
    super(isRecentOnly, `Plex Key Scan (${serverId})`);
    this.serverId = serverId;
  }

  protected async getScanSource(): Promise<PlexScanSource | null> {
    this.foundMediaIds.clear();

    const server = getAdditionalPlexServer(this.serverId);
    if (!server) {
      this.log('Plex server not found. Key scan skipped.', 'warn');
      return null;
    }

    const owner = await loadAdditionalServerOwner(server);
    if (!owner?.plexToken) {
      this.log(
        'Plex server owner is missing or has no token. Key scan skipped.',
        'warn',
        { ownerUserId: server.ownerUserId }
      );
      return null;
    }

    const { name, machineId, ip, port, useSsl, webAppUrl, libraries } = server;

    return {
      plexToken: owner.plexToken,
      plexSettings: { name, machineId, ip, port, useSsl, webAppUrl, libraries },
      libraries: libraries.filter((library) => library.enabled),
    };
  }

  protected async saveLibraryLastScan(
    libraryId: string,
    lastScan: number
  ): Promise<void> {
    if (this.serverRemoved()) {
      return;
    }

    const settings = getSettings();
    settings.plexServers = settings.plexServers.map((server) =>
      server.id === this.serverId
        ? {
            ...server,
            libraries: server.libraries.map((library) =>
              library.id === libraryId ? { ...library, lastScan } : library
            ),
          }
        : server
    );
    await settings.save();
  }

  /** A full run is authoritative: drops this server's keys from rows it did not find. */
  protected async afterScan(): Promise<void> {
    if (this.isRecentOnly || !this.running || this.serverRemoved()) {
      return;
    }

    const mediaRepository = getRepository(Media);
    const rows = await mediaRepository
      .createQueryBuilder('media')
      .where('media.plexServerKeys IS NOT NULL')
      .getMany();
    const stale = rows.filter(
      (media) =>
        !this.foundMediaIds.has(media.id) &&
        media.removePlexServerKeys(this.serverId)
    );

    for (const media of stale) {
      await mediaRepository.update(media.id, {
        plexServerKeys: media.plexServerKeys,
      });
    }

    if (stale.length > 0) {
      this.log(
        `Removed rating keys of ${stale.length} title(s) no longer on this server`,
        'info'
      );
    }
  }

  protected async processMovie(
    tmdbId: number,
    { ratingKey, is4k }: { ratingKey?: string; is4k?: boolean } = {}
  ): Promise<void> {
    if (!ratingKey) {
      return;
    }

    await this.recordKeys(tmdbId, MediaType.MOVIE, [
      { ratingKey, is4k: !!is4k },
    ]);
  }

  protected async processShow(
    tmdbId: number,
    _tvdbId: number | undefined,
    seasons: ProcessableSeason[],
    { ratingKey }: { ratingKey?: string } = {}
  ): Promise<void> {
    if (!ratingKey) {
      return;
    }

    const keys: ServerKey[] = [];
    if (seasons.some((season) => season.episodes > 0)) {
      keys.push({ ratingKey, is4k: false });
    }
    if (seasons.some((season) => season.episodes4k > 0)) {
      keys.push({ ratingKey, is4k: true });
    }

    await this.recordKeys(tmdbId, MediaType.TV, keys);
  }

  private async recordKeys(
    tmdbId: number,
    mediaType: MediaType,
    keys: ServerKey[]
  ): Promise<void> {
    if (keys.length === 0) {
      return;
    }

    const mediaRepository = getRepository(Media);

    await this.asyncLock.dispatch(tmdbId, async () => {
      const media = await mediaRepository.findOne({
        where: { tmdbId, mediaType },
      });

      if (!media || this.serverRemoved()) {
        return;
      }

      let changed = false;
      for (const { ratingKey, is4k } of keys) {
        if (media.setPlexServerKey(this.serverId, ratingKey, is4k)) {
          changed = true;
        }
      }

      // Only the key column, so no status subscriber and no concurrent write is touched.
      if (changed) {
        await mediaRepository.update(media.id, {
          plexServerKeys: media.plexServerKeys,
        });
        this.log(`Recorded rating key for ${media.tmdbId} (${mediaType})`);
      }

      if (!this.isRecentOnly) {
        this.foundMediaIds.add(media.id);
      }
    });
  }

  /** True once the server is gone from settings; cancels the run on first notice. */
  private serverRemoved(): boolean {
    if (getAdditionalPlexServer(this.serverId)) {
      return false;
    }

    if (this.running) {
      this.log('Plex server was removed. Key scan cancelled.', 'info');
      this.cancel();
    }
    return true;
  }
}
