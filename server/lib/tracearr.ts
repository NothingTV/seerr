import type {
  TracearrHistoryRecord,
  TracearrIdentity,
} from '@server/api/tracearr';
import TracearrAPI, {
  TracearrUnavailableError,
  tracearrWebBase,
} from '@server/api/tracearr';
import { MediaType } from '@server/constants/media';
import { getRepository } from '@server/datasource';
import Media from '@server/entity/Media';
import { User } from '@server/entity/User';
import type { MediaWatchDataResponse } from '@server/interfaces/api/mediaInterfaces';
import type { UserWatchDataResponse } from '@server/interfaces/api/userInterfaces';
import { getSettings } from '@server/lib/settings';
import { In } from 'typeorm';

export type MatchableUser = Pick<User, 'plexId' | 'plexUsername' | 'email'>;

export function isTracearrConfigured(): boolean {
  const { url, apiKey } = getSettings().tracearr;
  return !!url && !!apiKey;
}

export function getTracearrClient(): TracearrAPI | null {
  return isTracearrConfigured()
    ? new TracearrAPI(getSettings().tracearr)
    : null;
}

const sameText = (a?: string | null, b?: string | null): boolean =>
  !!a && !!b && a.toLowerCase() === b.toLowerCase();

/** 1..4 = the spec's rule that matched, 0 = no match */
export function matchRule(
  user: MatchableUser,
  identity: TracearrIdentity
): 0 | 1 | 2 | 3 | 4 {
  const plexAccounts = identity.accounts.filter(
    (account) => account.server_type === 'plex'
  );

  if (user.plexId != null) {
    const plexId = String(user.plexId);
    if (identity.plex_account_id === plexId) {
      return 1;
    }
    const byId = plexAccounts.filter(
      (account) =>
        account.external_user_id === plexId && account.external_user_id !== '1'
    );
    if (byId.some((account) => !account.removed_at)) {
      return 2;
    }
    if (byId.length > 0) {
      return 3;
    }
  }

  const owner = plexAccounts.some(
    (account) =>
      account.external_user_id === '1' &&
      (sameText(account.username, user.plexUsername) ||
        sameText(identity.email, user.email))
  );
  return owner ? 4 : 0;
}

export function findIdentity(
  user: MatchableUser,
  identities: TracearrIdentity[]
): TracearrIdentity | null {
  let best: TracearrIdentity | null = null;
  let bestRule = 5;
  for (const identity of identities) {
    const rule = matchRule(user, identity);
    if (rule !== 0 && rule < bestRule) {
      best = identity;
      bestRule = rule;
    }
  }
  return best;
}

export function usersOfIdentities<U extends MatchableUser>(
  users: U[],
  identities: TracearrIdentity[],
  identityIds: string[]
): U[] {
  const wanted = new Set(identityIds);
  return users.filter((user) =>
    identities.some(
      (identity) => wanted.has(identity.id) && matchRule(user, identity) > 0
    )
  );
}

export async function getMediaWatchData(
  media: Media
): Promise<MediaWatchDataResponse> {
  const client = getTracearrClient();
  if (!client) {
    return {};
  }

  let ref = `${media.mediaType === MediaType.MOVIE ? 'movie' : 'show'}:tmdb:${media.tmdbId}`;
  let stats = await client.getMediaStats(ref);
  if (!stats && media.mediaType === MediaType.TV && media.tvdbId) {
    ref = `show:tvdb:${media.tvdbId}`;
    stats = await client.getMediaStats(ref);
  }
  if (!stats) {
    return {};
  }

  const watchers = (await client.getMediaWatchers(ref)) ?? [];
  const identities = await client.getUsers();
  const seerrUsers = await getRepository(User)
    .createQueryBuilder('user')
    .where('user.plexId IS NOT NULL')
    .orWhere('user.plexUsername IS NOT NULL')
    .getMany();

  const { url, externalUrl } = getSettings().tracearr;
  const baseUrl = tracearrWebBase(externalUrl || url || '');

  return {
    data: {
      users: usersOfIdentities(
        seerrUsers,
        identities,
        watchers.map((watcher) => watcher.user.user_id)
      ),
      playCount: stats.windows.all_time.combined.plays,
      playCount30Days: stats.windows.last_30.combined.plays,
      playCount7Days: stats.windows.last_7.combined.plays,
    },
    tracearrUrl: `${baseUrl}/media/${stats.media_id}`,
  };
}

const RECENTLY_WATCHED_LIMIT = 20;
const SHOW_LOOKUP_CONCURRENCY = 4;

// Resolves each distinct show once, a few at a time. A plain failure skips
// that show; an outage aborts the whole lookup.
async function lookupShows(
  client: TracearrAPI,
  history: TracearrHistoryRecord[]
): Promise<Map<string, number | null>> {
  const ids = [
    ...new Set(
      history.flatMap((record) =>
        record.media_type === 'episode' && record.show_media_id
          ? [record.show_media_id]
          : []
      )
    ),
  ];
  const result = new Map<string, number | null>();
  let next = 0;
  const worker = async () => {
    while (next < ids.length) {
      const id = ids[next++];
      try {
        const show = await client.getMedia(id);
        result.set(id, show?.tmdb_id ?? null);
      } catch (e) {
        if (e instanceof TracearrUnavailableError) {
          throw e;
        }
        result.set(id, null);
      }
    }
  };
  await Promise.all(
    Array.from(
      { length: Math.min(SHOW_LOOKUP_CONCURRENCY, ids.length) },
      worker
    )
  );
  return result;
}

export async function getUserWatchData(
  user: MatchableUser
): Promise<UserWatchDataResponse> {
  const client = getTracearrClient();
  const identity = client ? findIdentity(user, await client.getUsers()) : null;
  if (!client || !identity) {
    return { recentlyWatched: [], playCount: 0 };
  }

  const stats = await client.getUserStats(identity.id);
  const history = await client.getUserHistory(identity.id);

  const showTmdbIds = await lookupShows(client, history);
  const keys: { tmdbId: number; mediaType: MediaType }[] = [];
  const seen = new Set<string>();

  for (const record of history) {
    let tmdbId: number | null = null;
    let mediaType: MediaType;
    if (record.media_type === 'movie') {
      tmdbId = record.tmdb_id;
      mediaType = MediaType.MOVIE;
    } else if (record.media_type === 'episode' && record.show_media_id) {
      tmdbId = showTmdbIds.get(record.show_media_id) ?? null;
      mediaType = MediaType.TV;
    } else {
      continue;
    }

    const key = `${mediaType}:${tmdbId}`;
    if (tmdbId == null || seen.has(key)) {
      continue;
    }
    seen.add(key);
    keys.push({ tmdbId, mediaType });
  }

  const rows = keys.length
    ? await getRepository(Media).find({
        where: { tmdbId: In(keys.map((key) => key.tmdbId)) },
      })
    : [];
  const recentlyWatched = keys.flatMap(({ tmdbId, mediaType }) => {
    const row = rows.find(
      (media) => media.tmdbId === tmdbId && media.mediaType === mediaType
    );
    return row ? [row] : [];
  });

  return {
    recentlyWatched: recentlyWatched.slice(0, RECENTLY_WATCHED_LIMIT),
    playCount: stats?.windows.all_time.plays ?? 0,
  };
}

const POPULAR_TITLE_LIMIT = 20;

export async function getPopularTitles(): Promise<
  { mediaType: 'movie' | 'tv'; tmdbId: number }[]
> {
  const client = getTracearrClient();
  if (!client) {
    return [];
  }

  const [movies, shows] = await Promise.all([
    client.getTopMedia('movie'),
    client.getTopMedia('show'),
  ]);

  return [...movies, ...shows]
    .filter((entry) => entry.tmdb_id !== null)
    .sort((a, b) => b.unique_users - a.unique_users || b.plays - a.plays)
    .slice(0, POPULAR_TITLE_LIMIT)
    .map((entry) => ({
      mediaType: entry.media_type === 'show' ? 'tv' : 'movie',
      tmdbId: entry.tmdb_id as number,
    }));
}
