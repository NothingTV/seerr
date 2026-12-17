---
title: Multiple Plex Servers
description: Learn how to add additional Plex servers owned by other Plex accounts
sidebar_position: 2
---

# Multiple Plex Servers

Seerr can serve users of more than one Plex server. Your main Plex server stays the one configured in **Settings → Plex**. Additional servers, owned by other Plex accounts, are added next to it. Each user gets a **home server**, and the **Play on Plex** button of that user leads to the home server.

:::info
Additional servers are meant for servers that hold the same content as the main server, for example two servers that read from the same storage but belong to different people. The main server alone decides what counts as available. Tautulli and watch statistics stay with the main server.
:::

## Prerequisites

- Seerr is set up with Plex as the media server and the main server works.
- The owner of the additional server has (or gets) an administrator account in Seerr. Seerr uses the Plex account of that administrator to talk to the additional server.

## Add an Additional Server

### 1. Create an administrator account for the second owner

Create a local user for the second server owner and give them the **Admin** permission. If the owner is already shared on your main server, you can import them instead (**Users → Import Plex Users**) and make them an administrator.

### 2. Link their Plex account

The new administrator signs in to Seerr and links their Plex account under **Profile → Settings → Linked Accounts**.

:::warning
The add dialog only works for an administrator whose Plex account is linked. Without a linked account the dialog shows a notice with a link to the linked accounts page, and no form.
:::

### 3. Add the server

The second administrator opens **Settings → Plex**, scrolls to **Additional Plex Servers** and clicks **Add Server**.

1. Pick one of the servers owned by that Plex account, or enter the address manually.
2. Adjust hostname, port, SSL and, if you want, the Web App URL.
3. Click **Add Server**. Seerr checks the connection and reads the name and the machine ID from the server. A server that is already configured (main or additional) is rejected.

The administrator who adds the server becomes its owner. This section is not shown in the setup wizard.

### 4. Choose the libraries

Click **Sync Libraries** on the new server and switch on the libraries Seerr should scan for it. The libraries of an additional server can have different names than those of the main server.

## Scan

The normal Plex scan (full scan and recently added) first scans the main server as before. After that, Seerr runs a **key scan** for every additional server over its enabled libraries. The key scan only records where each title lives on that server. It never creates media entries and never changes the status of a title. A title that exists only on the additional server is not added.

If an additional server fails (invalid token, server offline, owner removed), this is written to the log and everything else carries on: the main scan, the other servers and logins.

You can start a scan under **Settings → Plex → Manual Library Scan** or wait for the scheduled jobs.

## Users and Home Servers

**Login.** A Plex user can sign in if the main server or any additional server is shared with them (and **Enable New Plex Sign-In** is on, or the user was imported). A user without access to any configured server is rejected.

**Import.** **Users → Import Plex Users** lists the users of all servers, each user once, and shows which servers they have access to.

**Home server.** On login or import Seerr picks the home server. A user who has access to the main server gets the main server, otherwise the additional server with the lowest ID. The owner of an additional server has that server as home server. An existing home server is kept as long as the user still has access to it.

An administrator can change the home server under **Users → (user) → General → Plex Server**. The field is only shown while at least one additional server exists. **None** means the user gets no Plex links at all. This holds until the user's next Plex sign-in or import, when Seerr picks a server again if the user has access to one.

## Plex Links

The **Play on Plex** link (web and iOS) points to the home server of the signed-in user, using that server's machine ID, its Web App URL and the key the title has there.

- If the home server has no key for a title yet, for example before the first scan, there is no Play button. Seerr does not fall back to the main server, because the link would lead nowhere for that user.
- When a title is removed from the main server and the availability sync marks it as removed, the button disappears for everyone.

## Remove a Server

**Remove** on an additional server deletes its entry and its stored keys. Users who had this server as their home server are set to **None** and lose their Plex links until their next Plex login picks a new home server. No user accounts are deleted. The owner of an additional server cannot be deleted while the server exists.

## Troubleshooting

- **"Failed to retrieve your Plex servers" in the add dialog:** plex.tv could not be reached or the token of your account is no longer valid. Sign in with Plex again, or relink your account.
- **Users of the second server get no Play button:** check that the server's libraries are enabled, run a scan and check the home server of the user.
- **Check the logs** under **Settings → Logs** and look for the labels `Plex Servers`, `Plex Key Scan (<server id>)` for the key scan of an additional server, and `Plex Scan` for the line logged when a key scan fails.
