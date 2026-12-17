import type { TracearrIdentity } from '@server/api/tracearr';
import TracearrAPI from '@server/api/tracearr';
import type { User } from '@server/entity/User';
import { getSettings } from '@server/lib/settings';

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
  return users.filter((user) => {
    const found = findIdentity(user, identities);
    return !!found && wanted.has(found.id);
  });
}
