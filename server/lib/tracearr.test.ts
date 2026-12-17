import type { TracearrAccount, TracearrIdentity } from '@server/api/tracearr';
import { getSettings } from '@server/lib/settings';
import {
  findIdentity,
  isTracearrConfigured,
  matchRule,
  usersOfIdentities,
} from '@server/lib/tracearr';
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';

const account = (
  externalUserId: string,
  overrides: Partial<TracearrAccount> = {}
): TracearrAccount => ({
  server_type: 'plex',
  external_user_id: externalUserId,
  username: 'someone-else',
  removed_at: null,
  ...overrides,
});

const identity = (
  id: string,
  overrides: Partial<TracearrIdentity> = {}
): TracearrIdentity => ({
  id,
  username: `name-${id}`,
  email: null,
  plex_account_id: null,
  accounts: [],
  ...overrides,
});

const user = (overrides: Record<string, unknown> = {}) => ({
  plexId: 5001 as number | null,
  plexUsername: 'owner-a' as string | null,
  email: 'owner-a@example.test',
  ...overrides,
});

describe('tracearr identity matching', () => {
  it('rule 1: matches plex_account_id', () => {
    assert.equal(
      matchRule(user(), identity('a', { plex_account_id: '5001' })),
      1
    );
  });

  it('rule 2: matches a live plex account by external id', () => {
    assert.equal(
      matchRule(user(), identity('a', { accounts: [account('5001')] })),
      2
    );
  });

  it('rule 3: matches a removed plex account by external id', () => {
    assert.equal(
      matchRule(
        user(),
        identity('a', {
          accounts: [account('5001', { removed_at: '2025-01-01T00:00:00Z' })],
        })
      ),
      3
    );
  });

  it('rule 4: matches the owner account by username or email', () => {
    const owner = identity('a', {
      accounts: [account('1', { username: 'Owner-A' })],
    });
    assert.equal(matchRule(user({ plexId: null }), owner), 4);
    const byEmail = identity('b', {
      email: 'OWNER-A@example.test',
      accounts: [account('1')],
    });
    assert.equal(matchRule(user({ plexUsername: null }), byEmail), 4);
  });

  it('ignores external id 1 in rules 2 and 3', () => {
    const i = identity('a', {
      accounts: [account('1'), account('1', { removed_at: '2025-01-01' })],
    });
    assert.equal(matchRule(user({ plexId: 1 }), i), 0);
  });

  it('ignores non-plex accounts', () => {
    const i = identity('a', {
      accounts: [account('5001', { server_type: 'jellyfin' })],
    });
    assert.equal(matchRule(user(), i), 0);
  });

  it('does not match empty usernames or e-mails in rule 4', () => {
    const i = identity('a', { accounts: [account('1', { username: '' })] });
    assert.equal(
      matchRule(user({ plexId: null, plexUsername: '', email: '' }), i),
      0
    );
  });

  it('prefers the earlier rule', () => {
    const b = identity('b', {
      accounts: [account('1', { username: 'owner-a' })],
    });
    const a = identity('a', { accounts: [account('5001')] });
    assert.equal(findIdentity(user(), [b, a]), a);
  });

  it('keeps list order on a tie', () => {
    const first = identity('a', { accounts: [account('5001')] });
    const second = identity('b', { accounts: [account('5001')] });
    assert.equal(findIdentity(user(), [first, second]), first);
  });

  it('returns null when nothing matches', () => {
    assert.equal(findIdentity(user(), [identity('a')]), null);
  });

  it('maps several users to one identity', () => {
    const i = identity('a', { accounts: [account('5001'), account('5002')] });
    const other = identity('b', { accounts: [account('5003')] });
    const u1 = user();
    const u2 = user({ plexId: 5002 });
    const u3 = user({ plexId: 5003 });
    assert.deepEqual(usersOfIdentities([u1, u2, u3], [i, other], ['a']), [
      u1,
      u2,
    ]);
  });
});

describe('isTracearrConfigured', () => {
  const settings = getSettings();
  afterEach(() => {
    settings.tracearr = {};
  });

  it('needs both url and apiKey', () => {
    settings.tracearr = {};
    assert.equal(isTracearrConfigured(), false);
    settings.tracearr = { url: 'http://tracearr.example.test' };
    assert.equal(isTracearrConfigured(), false);
    settings.tracearr = { apiKey: 'key' };
    assert.equal(isTracearrConfigured(), false);
    settings.tracearr = { url: 'http://tracearr.example.test', apiKey: 'key' };
    assert.equal(isTracearrConfigured(), true);
  });
});
