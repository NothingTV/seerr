---
title: Tracearr
description: Learn how to show watch data from Tracearr in Seerr
sidebar_position: 3
---

# Tracearr

[Tracearr](https://github.com/connorgallopo/Tracearr) monitors your media servers and records who watched what. Seerr can read this watch data from Tracearr. Because Tracearr knows every Plex server you connect to it, the numbers cover all your servers together, which makes Tracearr a good fit next to [Multiple Plex Servers](./multiple-servers.md).

Tracearr is optional. Without it, Seerr works as before, with one exception: the **Popular on Our Servers** row appears in **Customize Discover** even without Tracearr, and stays hidden on the home page until Tracearr returns titles.

## What Tracearr Adds

When Tracearr is configured, Seerr shows:

- **Watch statistics on a title.** The **Manage** sidebar of a movie or series shows the play counts (all time, last 30 days, last 7 days) and the Seerr users who watched it, summed over all servers. Administrators only.
- **An Open in Tracearr link** in the same sidebar, which leads to the title in Tracearr.
- **Recently Watched on user profiles**, taken from the watch history of that user.
- **A Popular on Our Servers row on the home page**, with the most watched movies and series of the last 30 days. Every signed-in user sees it. The row only contains titles, no user names and no numbers. With **Hide Available Media** switched on, the row can be empty, because most of its titles are available. An empty row is hidden.

## Prerequisites

- A running Tracearr instance that Seerr can reach over the network.
- The owner of the Tracearr instance, who creates the API key.

## Set Up Tracearr

### 1. Create a public API key in Tracearr

In Tracearr, open the settings and create a **public API key**. The key starts with `trr_pub_`. It belongs to the owner of the Tracearr instance, so treat it like a password. Copy it when it is shown.

### 2. Enter it in Seerr

Open **Settings → Plex** and scroll to **Tracearr Settings**, directly below Tautulli.

| Field | Meaning | Example |
|---|---|---|
| **URL** | Address Seerr uses to reach Tracearr | `https://tracearr.example.com` |
| **API Key** | The public API key from Tracearr | `trr_pub_xxxxxxxx` |
| **External URL** | Optional. Address used for the **Open in Tracearr** link in your browser. If empty, the URL is used. | `https://tracearr.example.com` |

Click **Save Changes**. Seerr tests the connection with the new values before it keeps them. If the test fails (wrong address, wrong key, Tracearr offline), the settings stay as they were and Seerr shows **Unable to connect to Tracearr. Check the URL and the API key.**

To remove Tracearr, clear the URL and save. A cleared URL is saved without a connection test.

:::info
The URL must not end in a trailing slash. Set the External URL when Seerr reaches Tracearr through an internal address (for example inside a Docker network) that your browser cannot open.
:::

## Tracearr and Tautulli

Tracearr takes precedence. If both Tracearr and Tautulli are configured, Seerr reads watch data from Tracearr only and does not ask Tautulli. The data of the two services is never mixed. The **Open in Tautulli** link is not affected by this and still appears while Tautulli is configured. To go back to Tautulli, clear the Tracearr URL.

## How Users Are Matched

Tracearr describes people as identities, each with one or more media server accounts. Seerr matches its users to identities by their Plex account. A user who has no Plex account ID in Seerr can only match through the owner rule below, otherwise the user has no Tracearr data. This is not an error. Jellyfin and Emby users are not matched.

The first rule that applies is used:

1. The Plex account ID of the Seerr user equals the **Plex account ID** stored on the Tracearr identity.
2. The Plex account ID equals the **user ID of a current Plex account** of the identity.
3. The Plex account ID equals the user ID of a **removed** Plex account of the identity.
4. **Owner rule:** The identity has a Plex account with the user ID `1`, and either its user name equals the Plex user name of the Seerr user, or the e-mail address of the identity equals the e-mail address of the Seerr user. Capitalisation is ignored.

Two details are worth knowing:

- **The user ID `1` never matches by ID.** Plex reports the owner of a server as user `1` on that server. With two servers this ID is ambiguous, so rules 2 and 3 skip it and the owner rule (4) is used instead. If the owner does not show up, check that the Plex user name or the e-mail address in Seerr is the same as in Tracearr.
- **One match per user.** If several identities match a user, the one found by the earliest rule wins. If rules tie, the first in Tracearr's order is used. Counts are not added up. If several Seerr users match the same identity, all of them belong to it. The list of users who watched a title is the exception: a user appears there when any identity that matches them watched the title.

## What Is Not Shown

- **No 4K split.** Tracearr counts per title, not per version, so the 4K figures of the sidebar stay empty.
- **No numbers per server.** Counts are always the sum over all servers.
- **Recently Watched is limited.** It uses the 100 most recent plays of the user, lists each title once, newest first, with at most 20 titles. Episodes count for their series. Only titles that Seerr knows as media are listed.
- **Unknown titles.** A title Tracearr does not know shows no watch data.

## If Tracearr Is Down

Seerr never waits long for Tracearr. Requests time out after 5 seconds. After a connection failure, a server error, a rate limit (429) or an unreadable answer, Seerr treats Tracearr as unavailable and does not ask it during that time: 60 seconds, or the time given in the `Retry-After` header of a rate limit (up to 10 minutes). A rejected key (401 or 403) does not start this lock. The Tracearr spots stay empty (no statistics in the sidebar, no Recently Watched, no home page row), and all pages keep loading. Errors are written to the log with the label `Tracearr`.

Results are cached in memory for a short time (title and user data for 5 minutes, the user list for 1 hour, the popular titles for 15 minutes), so changes in Tracearr can take a few minutes to appear. Saving the Tracearr settings clears the caches.

## Troubleshooting

- **"Unable to connect to Tracearr. Check the URL and the API key." when saving:** check the URL, that Tracearr is reachable from the Seerr host, and that the key is a valid public API key.
- **A user shows no data:** the user needs a Plex account ID in Seerr (or must match the owner rule), and Tracearr must have seen a matching account. See [How Users Are Matched](#how-users-are-matched).
- **The home page row is missing:** the row only appears when Tracearr returns titles. Administrators can switch it on or off with **Customize Discover** on the home page.
- **Check the logs** under **Settings → Logs** and look for the label `Tracearr`.
