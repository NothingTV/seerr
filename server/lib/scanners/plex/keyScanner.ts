import type { PlexLibraryItem } from '@server/api/plexapi';
import { MediaType } from '@server/constants/media';
import { getRepository } from '@server/datasource';
import type { PlexServerKeys } from '@server/entity/Media';
import Media from '@server/entity/Media';
import {
  getAdditionalPlexServer,
  loadAdditionalServerOwner,
} from '@server/lib/plexServers';
import type { ProcessableSeason } from '@server/lib/scanners/baseScanner';
import type { PlexScanSource } from '@server/lib/scanners/plex';
import { PlexScanner } from '@server/lib/scanners/plex';
import { getSettings } from '@server/lib/settings';

/** Key scans must end on their own: the runner does not supersede them. */
const KEY_SCAN_TIMEOUT_MS = 60000;

interface ServerKey {
  ratingKey: string;
  is4k: boolean;
}

/**
 * Drops the keys of a server that are not in ratingKeys. A server entry left
 * without keys is dropped; an emptied map becomes null. Returns undefined if
 * nothing changes.
 */
function withoutUnlistedKeys(
  keys: PlexServerKeys | null | undefined,
  serverId: number,
  ratingKeys: ReadonlySet<string>
): PlexServerKeys | null | undefined {
  const serverKeys = keys?.[serverId];
  if (!keys || !serverKeys) {
    return undefined;
  }

  const kept = { ...serverKeys };
  for (const field of ['ratingKey', 'ratingKey4k'] as const) {
    const ratingKey = kept[field];
    if (ratingKey !== undefined && !ratingKeys.has(ratingKey)) {
      delete kept[field];
    }
  }
  if (
    kept.ratingKey === serverKeys.ratingKey &&
    kept.ratingKey4k === serverKeys.ratingKey4k
  ) {
    return undefined;
  }

  const next: PlexServerKeys = { ...keys };
  if (Object.keys(kept).length > 0) {
    next[serverId] = kept;
  } else {
    delete next[serverId];
  }
  return Object.keys(next).length > 0 ? next : null;
}

/**
 * Scans an additional Plex server with the title detection of PlexScanner,
 * but only records the server's rating keys on media rows that already
 * exist. Creates no rows and changes no status, season or primary key.
 */
export class PlexKeyScanner extends PlexScanner {
  private readonly serverId: number;
  /** Rating keys this full run listed or recorded; a stored key not in it is pruned. */
  private readonly seenRatingKeys = new Set<string>();

  public constructor(serverId: number, isRecentOnly: boolean) {
    super(isRecentOnly, `Plex Key Scan (${serverId})`);
    this.serverId = serverId;
  }

  protected async getScanSource(): Promise<PlexScanSource | null> {
    this.seenRatingKeys.clear();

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
      timeout: KEY_SCAN_TIMEOUT_MS,
    };
  }

  protected async saveLibraryLastScan(
    libraryId: string,
    lastScan: number
  ): Promise<void> {
    if (this.serverRemoved()) {
      return;
    }

    // In place: a route that holds this entry across an await keeps its edits.
    const library = getAdditionalPlexServer(this.serverId)?.libraries.find(
      (entry) => entry.id === libraryId
    );
    if (!library) {
      return;
    }

    library.lastScan = lastScan;
    const settings = getSettings();
    await settings.save();
  }

  /**
   * A full run is authoritative: drops this server's keys that the run
   * neither listed nor recorded. A title that failed processing keeps its key.
   */
  protected async afterScan(): Promise<void> {
    if (this.isRecentOnly || !this.running || this.serverRemoved()) {
      return;
    }

    const mediaRepository = getRepository(Media);
    const candidates = await mediaRepository
      .createQueryBuilder('media')
      .select(['media.id', 'media.tmdbId', 'media.plexServerKeys'])
      .where('media.plexServerKeys IS NOT NULL')
      .getMany();

    let pruned = 0;
    for (const candidate of candidates) {
      if (
        withoutUnlistedKeys(
          candidate.plexServerKeys,
          this.serverId,
          this.seenRatingKeys
        ) === undefined
      ) {
        continue;
      }

      // Re-read right before writing, so a key another scan wrote meanwhile stays.
      await this.asyncLock.dispatch(candidate.tmdbId, async () => {
        const current = await mediaRepository.findOne({
          select: { id: true, plexServerKeys: true },
          where: { id: candidate.id },
        });
        const next = withoutUnlistedKeys(
          current?.plexServerKeys,
          this.serverId,
          this.seenRatingKeys
        );
        if (next === undefined) {
          return;
        }

        await mediaRepository.update(candidate.id, { plexServerKeys: next });
        pruned += 1;
      });
    }

    if (pruned > 0) {
      this.log(
        `Removed rating keys of ${pruned} title(s) no longer on this server`,
        'info'
      );
    }
  }

  /** Notes the item's rating keys before processing, so a failure keeps them. */
  protected async processItem(plexitem: PlexLibraryItem): Promise<void> {
    if (!this.isRecentOnly) {
      for (const ratingKey of [
        plexitem.ratingKey,
        plexitem.parentRatingKey,
        plexitem.grandparentRatingKey,
      ]) {
        if (ratingKey) {
          this.seenRatingKeys.add(ratingKey);
        }
      }
    }

    await super.processItem(plexitem);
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

    if (!this.isRecentOnly) {
      // Hama titles store keys of episodes, which the library listing lacks.
      for (const { ratingKey } of keys) {
        this.seenRatingKeys.add(ratingKey);
      }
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
