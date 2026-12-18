import type { TracearrSettings } from '@server/lib/settings';
import logger from '@server/logger';
import { proxyRequestInterceptor } from '@server/utils/customProxyAgent';
import { userAgentRequestInterceptor } from '@server/utils/userAgent';
import type { AxiosInstance } from 'axios';
import axios from 'axios';

export interface TracearrServer {
  server_id: string;
  server_name: string;
  status: string;
}

export interface TracearrMeasures {
  plays: number;
  watch_time_ms: number;
  unique_users: number;
}

export interface TracearrMediaStats {
  media_id: string;
  windows: Record<
    'all_time' | 'last_30' | 'last_7',
    { combined: TracearrMeasures }
  >;
}

export interface TracearrWatcher {
  user: { user_id: string };
  plays: number;
}

export interface TracearrMediaIdentity {
  id: string;
  media_type: string;
  tmdb_id: number | null;
  tvdb_id: number | null;
}

export interface TracearrAccount {
  server_type: string;
  external_user_id: string;
  username: string;
  removed_at: string | null;
}

export interface TracearrIdentity {
  id: string;
  username: string;
  email: string | null;
  plex_account_id: string | null;
  accounts: TracearrAccount[];
}

export interface TracearrUserStats {
  windows: Record<
    'all_time' | 'last_30' | 'last_7',
    { plays: number; watch_time_ms: number }
  >;
}

export interface TracearrHistoryRecord {
  media_type: string;
  media_id: string | null;
  show_media_id: string | null;
  tmdb_id: number | null;
  started_at: string;
}

export interface TracearrTopMedia {
  media_type: 'movie' | 'show';
  tmdb_id: number | null;
  plays: number;
  unique_users: number;
}

export class TracearrUnavailableError extends Error {
  constructor(message = 'Unable to connect to Tracearr.') {
    super(message);
    this.name = 'TracearrUnavailableError';
  }
}

const API_PATH = '/api/v2/public';
const REQUEST_TIMEOUT_MS = 5000;
const OUTAGE_LOCK_MS = 60_000;
const PAGE_SIZE = 100;
const MAX_USER_PAGES = 100;
const DEFAULT_RATE_LIMIT_LOCK_MS = 60_000;
const MAX_RETRY_AFTER_S = 600;

const TTL_TITLE = 300;
const TTL_USER = 300;
const TTL_USER_LIST = 3600;
const TTL_TOP_MEDIA = 900;
const TTL_IDENTITY = 86400;

const cache = new Map<string, { expires: number; value: unknown }>();
const lockedUntil = new Map<string, number>();

export function resetTracearrState(): void {
  cache.clear();
  lockedUntil.clear();
}

/** The web address of the instance: no trailing slashes, no API path. */
export const tracearrWebBase = (url: string): string => {
  let base = url.trim().replace(/\/+$/, '');
  if (base.endsWith(API_PATH)) {
    base = base.slice(0, -API_PATH.length).replace(/\/+$/, '');
  }
  return base;
};

const normaliseBaseUrl = (url: string): string =>
  `${tracearrWebBase(url)}${API_PATH}`;

const retryAfterMs = (e: unknown): number => {
  const raw = (e as { response?: { headers?: Record<string, unknown> } })
    ?.response?.headers?.['retry-after'];
  const seconds = typeof raw === 'string' || typeof raw === 'number' ? raw : '';
  if (/^\d+$/.test(String(seconds))) {
    const value = Number(seconds);
    if (value > 0 && value <= MAX_RETRY_AFTER_S) {
      return value * 1000;
    }
  }
  return DEFAULT_RATE_LIMIT_LOCK_MS;
};

const statusOf = (e: unknown): number | undefined =>
  (e as { response?: { status?: number } })?.response?.status;

class TracearrAPI {
  private axios: AxiosInstance;
  private baseUrl: string;

  constructor(settings: TracearrSettings) {
    this.baseUrl = normaliseBaseUrl(settings.url ?? '');
    this.axios = axios.create({
      baseURL: this.baseUrl,
      timeout: REQUEST_TIMEOUT_MS,
      headers: { Authorization: `Bearer ${settings.apiKey ?? ''}` },
    });
    this.axios.interceptors.request.use(proxyRequestInterceptor);
    this.axios.interceptors.request.use(userAgentRequestInterceptor);
  }

  public async getServers(): Promise<TracearrServer[]> {
    const body = await this.request<{ data: TracearrServer[] }>(
      '/servers',
      undefined,
      { honourLock: false }
    );
    if (!body || !Array.isArray(body.data)) {
      throw new Error('Tracearr did not return a server list');
    }
    return body.data;
  }

  public async getMediaStats(ref: string): Promise<TracearrMediaStats | null> {
    return this.cached(`stats:${ref}`, TTL_TITLE, () =>
      this.request<TracearrMediaStats>(
        `/media/${encodeURIComponent(ref)}/stats`
      )
    );
  }

  public async getMediaWatchers(
    ref: string
  ): Promise<TracearrWatcher[] | null> {
    return this.cached(`watchers:${ref}`, TTL_TITLE, async () => {
      const body = await this.request<{ watchers: TracearrWatcher[] }>(
        `/media/${encodeURIComponent(ref)}/watchers`,
        { window: 'all_time' }
      );
      return body ? body.watchers : null;
    });
  }

  public async getMedia(ref: string): Promise<TracearrMediaIdentity | null> {
    return this.cached(`media:${ref}`, TTL_IDENTITY, () =>
      this.request<TracearrMediaIdentity>(`/media/${encodeURIComponent(ref)}`)
    );
  }

  public async getUsers(): Promise<TracearrIdentity[]> {
    return (
      (await this.cached('users', TTL_USER_LIST, async () => {
        const users: TracearrIdentity[] = [];
        const seenCursors = new Set<string>();
        let cursor: string | null = null;
        let pages = 0;
        do {
          pages++;
          const params: Record<string, unknown> = {
            pageSize: PAGE_SIZE,
            include_removed: true,
          };
          if (cursor) {
            params.cursor = cursor;
          }
          const body: {
            data: TracearrIdentity[];
            meta?: { nextCursor?: string | null };
          } | null = await this.request('/users', params);
          if (!body) {
            throw new Error('Tracearr returned 404 for the user list');
          }
          users.push(...(body.data ?? []));
          cursor = body.meta?.nextCursor ?? null;
          if (cursor && (seenCursors.has(cursor) || pages >= MAX_USER_PAGES)) {
            logger.warn('Stopped reading the Tracearr user list early', {
              label: 'Tracearr',
              pages,
            });
            break;
          }
          if (cursor) {
            seenCursors.add(cursor);
          }
        } while (cursor);
        return users;
      })) ?? []
    );
  }

  public async getUserStats(id: string): Promise<TracearrUserStats | null> {
    return this.cached(`userstats:${id}`, TTL_USER, () =>
      this.request<TracearrUserStats>(`/users/${encodeURIComponent(id)}/stats`)
    );
  }

  public async getUserHistory(id: string): Promise<TracearrHistoryRecord[]> {
    return (
      (await this.cached(`history:${id}`, TTL_USER, async () => {
        const body = await this.request<{ data: TracearrHistoryRecord[] }>(
          `/users/${encodeURIComponent(id)}/history`,
          { pageSize: PAGE_SIZE }
        );
        if (!body) {
          throw new Error('Tracearr returned 404 for the user history');
        }
        return body.data ?? [];
      })) ?? []
    );
  }

  public async getTopMedia(
    mediaType: 'movie' | 'show'
  ): Promise<TracearrTopMedia[]> {
    return (
      (await this.cached(`top:${mediaType}`, TTL_TOP_MEDIA, async () => {
        const body = await this.request<{ data: TracearrTopMedia[] }>(
          '/top-media',
          { media_type: mediaType, days: 30, sort: 'viewers', pageSize: 20 }
        );
        if (!body) {
          throw new Error('Tracearr returned 404 for the top media list');
        }
        return body.data ?? [];
      })) ?? []
    );
  }

  private assertAvailable(): void {
    const until = lockedUntil.get(this.baseUrl);
    if (until !== undefined) {
      if (Date.now() < until) {
        throw new TracearrUnavailableError();
      }
      lockedUntil.delete(this.baseUrl);
    }
  }

  // Results, including "not found" (null), are cached per base URL.
  private async cached<T>(
    key: string,
    ttlSeconds: number,
    load: () => Promise<T | null>
  ): Promise<T | null> {
    this.assertAvailable();
    const fullKey = `${this.baseUrl}|${key}`;
    const hit = cache.get(fullKey);
    if (hit && hit.expires > Date.now()) {
      return hit.value as T | null;
    }
    const value = await load();
    cache.set(fullKey, { expires: Date.now() + ttlSeconds * 1000, value });
    return value;
  }

  // Resolves null on 404. Outages throw TracearrUnavailableError and, unless
  // the caller opts out, lock the base URL for a minute.
  private async request<T>(
    path: string,
    params?: Record<string, unknown>,
    options: { honourLock: boolean } = { honourLock: true }
  ): Promise<T | null> {
    if (options.honourLock) {
      this.assertAvailable();
    }
    try {
      const response = await this.axios.get<T>(
        path,
        params ? { params } : undefined
      );
      if (typeof response.data !== 'object' || response.data === null) {
        // e.g. an HTML login page served by a proxy with status 200
        throw new Error('Tracearr returned a malformed response');
      }
      return response.data;
    } catch (e) {
      const status = statusOf(e);
      if (status === 404) {
        return null;
      }
      if (status === 429) {
        if (options.honourLock) {
          lockedUntil.set(this.baseUrl, Date.now() + retryAfterMs(e));
        }
        logger.warn('Tracearr is rate limiting requests', {
          label: 'Tracearr',
        });
        throw new TracearrUnavailableError();
      }
      if (status === undefined || status >= 500) {
        if (options.honourLock) {
          lockedUntil.set(this.baseUrl, Date.now() + OUTAGE_LOCK_MS);
        }
        logger.error('Tracearr is unavailable', {
          label: 'Tracearr',
          errorMessage: (e as Error)?.message ?? String(e),
        });
        throw new TracearrUnavailableError();
      }
      logger.error(`Tracearr request failed with status ${status}`, {
        label: 'Tracearr',
        path,
      });
      throw new Error(`Tracearr request failed with status ${status}`);
    }
  }
}

export default TracearrAPI;
