import TracearrAPI, {
  resetTracearrState,
  TracearrUnavailableError,
} from '@server/api/tracearr';
import type { AxiosInstance } from 'axios';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';

const settings = { url: 'http://tracearr.test', apiKey: 'trr_pub_test' };

function getAxios(api: TracearrAPI): AxiosInstance {
  return (api as unknown as { axios: AxiosInstance }).axios;
}

function stubGet(api: TracearrAPI, impl: (...args: unknown[]) => unknown) {
  return mock.method(getAxios(api), 'get', impl as never);
}

const statsBody = { media_id: 'm1', windows: {} };

describe('TracearrAPI', () => {
  beforeEach(() => {
    resetTracearrState();
  });

  afterEach(() => {
    mock.timers.reset();
    mock.restoreAll();
  });

  it('sends the bearer header and the public base path', async () => {
    const api = new TracearrAPI(settings);
    const get = stubGet(api, async () => ({ data: { data: [] } }));
    await api.getServers();
    const instance = getAxios(api);
    assert.match(String(get.mock.calls[0].arguments[0]), /\/servers$/);
    assert.equal(
      instance.defaults.baseURL,
      'http://tracearr.test/api/v2/public'
    );
    assert.equal(
      (instance.defaults.headers as unknown as Record<string, string>)
        .Authorization,
      'Bearer trr_pub_test'
    );
  });

  it('normalises the url', () => {
    for (const url of [
      'http://tracearr.test/',
      'http://tracearr.test/api/v2/public',
      'http://tracearr.test/api/v2/public/',
    ]) {
      const api = new TracearrAPI({ ...settings, url });
      assert.equal(
        getAxios(api).defaults.baseURL,
        'http://tracearr.test/api/v2/public'
      );
    }
  });

  it('reads every page of the user list', async () => {
    const api = new TracearrAPI(settings);
    const get = stubGet(api, async (...args: unknown[]) => {
      const cursor = (args[1] as { params: { cursor?: string } }).params.cursor;
      return cursor
        ? { data: { data: [{ id: 'u2' }], meta: { nextCursor: null } } }
        : { data: { data: [{ id: 'u1' }], meta: { nextCursor: 'c1' } } };
    });
    const users = await api.getUsers();
    assert.deepEqual(
      users.map((u) => u.id),
      ['u1', 'u2']
    );
    const params = (get.mock.calls[1].arguments[1] as { params: object })
      .params;
    assert.partialDeepStrictEqual(params, { cursor: 'c1', pageSize: 100 });
  });

  it('returns null for an unknown title', async () => {
    const api = new TracearrAPI(settings);
    let fail = true;
    const get = stubGet(api, async () => {
      if (fail) {
        fail = false;
        throw { response: { status: 404 } };
      }
      return { data: { data: statsBody } };
    });
    assert.equal(await api.getMediaStats('movie:tmdb:1'), null);
    assert.ok(await api.getMediaStats('movie:tmdb:2'));
    assert.equal(get.mock.calls.length, 2);
  });

  it('caches title stats', async () => {
    const api = new TracearrAPI(settings);
    const get = stubGet(api, async () => ({ data: { data: statsBody } }));
    await api.getMediaStats('movie:tmdb:1');
    await api.getMediaStats('movie:tmdb:1');
    assert.equal(get.mock.calls.length, 1);
  });

  it('locks for 60 seconds after an outage', async () => {
    mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
    const api = new TracearrAPI(settings);
    const get = stubGet(api, async () => {
      throw { code: 'ECONNABORTED' };
    });
    await assert.rejects(
      api.getMediaStats('movie:tmdb:1'),
      TracearrUnavailableError
    );
    await assert.rejects(
      api.getMediaStats('movie:tmdb:1'),
      TracearrUnavailableError
    );
    assert.equal(get.mock.calls.length, 1);
    mock.timers.tick(61_000);
    await assert.rejects(
      api.getMediaStats('movie:tmdb:1'),
      TracearrUnavailableError
    );
    assert.equal(get.mock.calls.length, 2);
  });

  it('does not lock on 401', async () => {
    const api = new TracearrAPI(settings);
    const get = stubGet(api, async () => {
      throw { response: { status: 401 } };
    });
    await assert.rejects(api.getMediaStats('movie:tmdb:1'), (e) => {
      return e instanceof Error && !(e instanceof TracearrUnavailableError);
    });
    await assert.rejects(api.getMediaStats('movie:tmdb:1'));
    assert.equal(get.mock.calls.length, 2);
  });

  it('getServers ignores the lock', async () => {
    const api = new TracearrAPI(settings);
    const get = stubGet(api, async () => {
      throw { code: 'ECONNABORTED' };
    });
    await assert.rejects(api.getTopMedia('movie'), TracearrUnavailableError);
    await assert.rejects(api.getServers());
    assert.equal(get.mock.calls.length, 2);
  });

  it('treats a non-json 200 body as an outage', async () => {
    const api = new TracearrAPI(settings);
    const get = stubGet(api, async () => ({ data: '<html>login</html>' }));
    await assert.rejects(
      api.getMediaStats('movie:tmdb:1'),
      TracearrUnavailableError
    );
    await assert.rejects(
      api.getMediaStats('movie:tmdb:1'),
      TracearrUnavailableError
    );
    assert.equal(get.mock.calls.length, 1);
  });

  it('requests top media for 30 days by viewers', async () => {
    const api = new TracearrAPI(settings);
    const get = stubGet(api, async () => ({ data: { data: [] } }));
    await api.getTopMedia('movie');
    assert.deepEqual(
      (get.mock.calls[0].arguments[1] as { params: object }).params,
      { media_type: 'movie', days: 30, sort: 'viewers', pageSize: 20 }
    );
  });

  it('getServers rejects on 404 and on a body without a data list', async () => {
    const api = new TracearrAPI(settings);
    stubGet(api, async () => {
      throw { response: { status: 404 } };
    });
    await assert.rejects(api.getServers(), (e) => {
      return e instanceof Error && !(e instanceof TracearrUnavailableError);
    });
    mock.restoreAll();
    const other = new TracearrAPI(settings);
    stubGet(other, async () => ({ data: { foo: 1 } }));
    await assert.rejects(other.getServers());
  });

  it('list endpoints throw on 404 and cache nothing', async () => {
    const api = new TracearrAPI(settings);
    let fail = true;
    const get = stubGet(api, async () => {
      if (fail) {
        throw { response: { status: 404 } };
      }
      return { data: { data: [], meta: { nextCursor: null } } };
    });
    await assert.rejects(api.getUsers());
    await assert.rejects(api.getTopMedia('movie'));
    await assert.rejects(api.getUserHistory('u1'));
    assert.equal(get.mock.calls.length, 3);
    fail = false;
    assert.deepEqual(await api.getUsers(), []);
    assert.equal(get.mock.calls.length, 4);
  });

  it('locks for the Retry-After seconds after a 429', async () => {
    mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
    const api = new TracearrAPI(settings);
    const get = stubGet(api, async () => {
      throw { response: { status: 429, headers: { 'retry-after': '120' } } };
    });
    await assert.rejects(
      api.getMediaStats('movie:tmdb:1'),
      TracearrUnavailableError
    );
    await assert.rejects(
      api.getMediaStats('movie:tmdb:1'),
      TracearrUnavailableError
    );
    assert.equal(get.mock.calls.length, 1);
    mock.timers.tick(61_000);
    await assert.rejects(
      api.getMediaStats('movie:tmdb:1'),
      TracearrUnavailableError
    );
    assert.equal(get.mock.calls.length, 1);
    mock.timers.tick(60_000);
    await assert.rejects(
      api.getMediaStats('movie:tmdb:1'),
      TracearrUnavailableError
    );
    assert.equal(get.mock.calls.length, 2);
  });

  it('locks for 60 seconds after a 429 without Retry-After', async () => {
    mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
    const api = new TracearrAPI(settings);
    const get = stubGet(api, async () => {
      throw { response: { status: 429, headers: {} } };
    });
    await assert.rejects(
      api.getMediaStats('movie:tmdb:1'),
      TracearrUnavailableError
    );
    mock.timers.tick(59_000);
    await assert.rejects(
      api.getMediaStats('movie:tmdb:1'),
      TracearrUnavailableError
    );
    assert.equal(get.mock.calls.length, 1);
    mock.timers.tick(2_000);
    await assert.rejects(
      api.getMediaStats('movie:tmdb:1'),
      TracearrUnavailableError
    );
    assert.equal(get.mock.calls.length, 2);
  });

  it('stops reading the user list when the cursor repeats', async () => {
    const api = new TracearrAPI(settings);
    const get = stubGet(api, async () => ({
      data: { data: [{ id: 'u1' }], meta: { nextCursor: 'same' } },
    }));
    const users = await api.getUsers();
    assert.ok(users.length >= 1);
    assert.ok(get.mock.calls.length <= 3);
  });

  it('asks for removed accounts when listing users', async () => {
    const api = new TracearrAPI(settings);
    const get = stubGet(api, async () => ({
      data: { data: [], meta: { nextCursor: null } },
    }));
    await api.getUsers();
    assert.partialDeepStrictEqual(
      (get.mock.calls[0].arguments[1] as { params: object }).params,
      { include_removed: true }
    );
  });
});
