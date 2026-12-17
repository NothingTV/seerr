# Mehrere Plex-Server Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Neben dem bestehenden Plex-Server lassen sich weitere Plex-Server anderer Besitzer eintragen; deren User können sich anmelden und importiert werden, und „Auf Plex wiedergeben“ führt jeden User auf seinen eigenen Server.

**Architecture:** `settings.plex` bleibt der primäre Server (ID `0`) und wird nicht umgebaut. Zusatzserver liegen in `settings.plexServers`, ihr Besitzer ist ein Seerr-User, dessen `plexToken` benutzt wird. Ein Unter-Scanner des Plex-Scanners sammelt pro Zusatzserver nur `ratingKey`s in einer JSON-Spalte auf `Media`; `Media` liefert daraus URLs pro Server, und das Frontend wählt anhand von `User.plexServerId`.

**Tech Stack:** TypeScript, Express, TypeORM (SQLite und Postgres), Next.js/React, SWR, Formik, `node:test` + `supertest`.

**Spec:** `docs/superpowers/specs/2026-12-17-multi-plex-design.md` (deutsch; vor jeder Aufgabe lesen).

## Global Constraints

- Branch `feat/multi-plex` ab `develop`. Nicht auf `develop` committen, nichts pushen.
- Bestehende Strukturen ergänzen, nicht umbauen: `settings.plex`, `Media.ratingKey`, `ratingKey4k`, `plexRatingKeys`, `mediaUrl*`, `iOSPlexUrl*` behalten Form und Bedeutung. `server/lib/availabilitySync.ts` wird nicht angefasst.
- Ohne Zusatzserver verhält sich alles exakt wie vorher.
- Server-IDs: `0` = primär, positive Zahl = Zusatzserver, `null` = keiner. Konstante `PRIMARY_PLEX_SERVER_ID = 0`.
- Jede Schemaänderung: je eine Migration in `server/migration/sqlite` und `server/migration/postgres`, gleicher Klassenname, Stil der vorhandenen `…-AddMediaPlexRatingKeys.ts`.
- Jede neue oder geänderte Route steht in `seerr-api.yml`.
- UI-Texte über `defineMessages`, danach `pnpm i18n:extract`; `src/i18n/locale/de.json` von Hand ergänzen.
- Fehler eines Zusatzservers (Token ungültig, nicht erreichbar, Besitzer fehlt) werden protokolliert und brechen weder Login noch Scan der anderen Server ab.
- Tests: `pnpm test <datei>` (Runner `node:test`, DB über `setupTestDb()` aus `@server/test/db`, Vorbilder: `server/routes/media.test.ts`, `server/lib/scanners/plex/plex.test.ts`). Vor jedem Commit: `pnpm typecheck && pnpm lint`.
- Commit-Format wie im Repo (`feat(plex): …`).

## Review Focus

1. **Besitzer-Token eines Zusatzservers ungültig oder plex.tv wirft:** User des primären Servers melden sich weiter an. Test in Task 4.
2. **Besitzer-User existiert nicht mehr oder hat kein Token:** Server gilt als nicht zugänglich, sein Scan wird mit Warnung übersprungen; das Löschen eines Besitzers wird abgelehnt. Tests in Task 4, 6 und 7.
3. **Titel hat einen Schlüssel auf dem Zusatzserver, aber keinen primären `ratingKey` mehr:** keine URL für den Zusatzserver. Test in Task 2.
4. **`User.plexServerId` zeigt auf eine ID, die es nicht (mehr) gibt, oder ist `null`:** keine Plex-Links, kein Ausweichen auf den primären Server. Test in Task 8.
5. **Voller Schlüssel-Scan wird abgebrochen oder scheitert mittendrin:** kein Schlüssel wird entfernt. Test in Task 7.

---

## File Structure

| Datei | Verantwortung |
|---|---|
| `server/lib/settings/index.ts` (ändern) | Typ `AdditionalPlexServer`, Felder `plexServers`, `plexServerSeq` |
| `server/lib/plexServers.ts` (neu) | Serverliste, Zugriffsprüfung, Heimatserver-Wahl, Freigabeliste, Entfernen |
| `server/entity/Media.ts` (ändern) | Spalte `plexServerKeys`, Feld `plexServerUrls`, Helfer |
| `server/entity/User.ts` (ändern) | Spalte `plexServerId` |
| `server/api/plextv.ts`, `server/api/plexapi.ts` (ändern) | `checkUserAccess(userId, machineId)`, Library-Abgleich ohne Settings-Schreibzugriff |
| `server/routes/auth.ts`, `server/routes/user/index.ts`, `server/routes/user/usersettings.ts` (ändern) | Login, Import, Heimatserver setzen |
| `server/routes/settings/plexServers.ts` (neu) | CRUD und Libraries der Zusatzserver, gemountet unter `/settings/plex/servers` |
| `server/lib/scanners/plex/index.ts` (ändern) | drei überschreibbare Haken, sonst unverändert |
| `server/lib/scanners/plex/keyScanner.ts` (neu) | `PlexKeyScanner` |
| `server/lib/scanners/plex/runner.ts` (neu) | primärer Scan, danach Schlüssel-Scans |
| `src/utils/plexServerUrls.ts` (neu) | `selectPlexUrls` |
| `src/hooks/useDeepLinks.ts` und Aufrufer (ändern) | Linkwahl nach Heimatserver |
| `src/components/Settings/SettingsPlexServers/` (neu) | Abschnitt „Weitere Plex-Server“ |

---

### Task 1: Einstellungen und Serverliste

**Files:**
- Modify: `server/lib/settings/index.ts`
- Create: `server/lib/plexServers.ts`
- Test: `server/lib/plexServers.test.ts`

**Interfaces:**
- Produces:

```ts
// server/lib/settings/index.ts
export interface AdditionalPlexServer {
  id: number; name: string; machineId: string;
  ip: string; port: number; useSsl?: boolean; webAppUrl?: string;
  libraries: Library[]; ownerUserId: number;
}
// AllSettings: plexServers: AdditionalPlexServer[] (Standard []),
//              plexServerSeq: number (Standard 0, zuletzt vergebene ID)
// Getter/Setter `plexServers`, `plexServerSeq` nach dem Muster von `radarr`.

// server/lib/plexServers.ts
export const PRIMARY_PLEX_SERVER_ID = 0;
export interface PlexServerInfo {
  id: number; name: string; machineId: string;
  webAppUrl?: string; ownerUserId: number;
}
/** Primär zuerst (nur wenn settings.plex.machineId gesetzt, ownerUserId 1), dann Zusatzserver nach id. */
export function getAllPlexServers(): PlexServerInfo[];
export function getAdditionalPlexServer(id: number): AdditionalPlexServer | undefined;
/** Erhöht plexServerSeq und gibt den neuen Wert zurück; speichert nicht. */
export function nextPlexServerId(): number;
```

- [ ] **Step 1: Failing tests** in `server/lib/plexServers.test.ts`:
  - `getAllPlexServers` liefert `[]`, wenn `settings.plex.machineId` leer ist und keine Zusatzserver existieren.
  - Mit `settings.plex = {machineId:'primary', name:'A', webAppUrl:'https://a'}` und `plexServers = [{id:2,…},{id:1,…}]`: Reihenfolge der IDs ist `[0, 1, 2]`, Eintrag 0 hat `ownerUserId === 1`.
  - `nextPlexServerId()` zweimal aufgerufen liefert `1`, dann `2`; nach Entfernen aller Server liefert der nächste Aufruf `3`.
- [ ] **Step 2:** `pnpm test server/lib/plexServers.test.ts` → FAIL (Modul fehlt).
- [ ] **Step 3:** Typ, Standardwerte und Getter/Setter in den Settings ergänzen; `plexServers.ts` implementieren. Prüfen, dass eine bestehende `settings.json` ohne die neuen Felder beim Laden die Standardwerte bekommt (so wie andere nachträglich ergänzte Felder).
- [ ] **Step 4:** Test → PASS. `pnpm typecheck`.
- [ ] **Step 5:** Commit `feat(plex): add additional plex server settings`.

---

### Task 2: Schlüssel und URLs pro Server auf `Media`

**Files:**
- Modify: `server/entity/Media.ts`
- Create: `server/migration/sqlite/1797500000001-AddMediaPlexServerKeys.ts`, `server/migration/postgres/1797500000001-AddMediaPlexServerKeys.ts`
- Test: `server/entity/Media.test.ts` (neu)

**Interfaces:**
- Consumes: `getAdditionalPlexServer` aus Task 1 (bzw. `getSettings().plexServers`).
- Produces:

```ts
export type PlexServerKeys = Record<number, { ratingKey?: string; ratingKey4k?: string }>;
export type PlexServerUrls = Record<number, {
  mediaUrl?: string; mediaUrl4k?: string; iOSPlexUrl?: string; iOSPlexUrl4k?: string;
}>;
// Media:
public plexServerKeys?: PlexServerKeys | null;   // Spalte "plexServerKeys" text nullable, JSON-Transformer wie plexRatingKeys
public plexServerUrls?: PlexServerUrls;          // nicht gespeichert
/** true, wenn sich etwas geändert hat */
public setPlexServerKey(serverId: number, ratingKey: string, is4k: boolean): boolean;
/** entfernt alle Schlüssel dieses Servers; leeres Objekt wird zu null; true bei Änderung */
public removePlexServerKeys(serverId: number): boolean;
```

Regeln, die Signatur und Tests nicht festlegen:
- `setPlexUrls()` baut `plexServerUrls` nur bei `mediaServerType == PLEX`, mit exakt demselben URL-Format wie für den primären Server, aber `machineId` und `webAppUrl` des jeweiligen Zusatzservers. Schlüssel von Servern, die nicht mehr in den Einstellungen stehen, werden übergangen.
- `mediaUrl`/`iOSPlexUrl` eines Servers entstehen nur, wenn `this.ratingKey` gesetzt ist; `mediaUrl4k`/`iOSPlexUrl4k` nur mit `this.ratingKey4k`.
- `resetServiceData(false)` entfernt bei allen Servern `ratingKey`, `(true)` entfernt `ratingKey4k`, `()` setzt `plexServerKeys = null`.

- [ ] **Step 1: Failing tests** in `server/entity/Media.test.ts` (Settings: `mediaServerType = PLEX`, primär `machineId 'P'`, Zusatzserver `{id:1, machineId:'S', webAppUrl:'https://plex.b.example'}`):

```ts
it('builds urls for an additional server', () => {
  const m = new Media({ ratingKey: '10', plexServerKeys: { 1: { ratingKey: '77' } } });
  m.setPlexUrls();
  assert.equal(m.mediaUrl, 'https://app.plex.tv/desktop#!/server/P/details?key=%2Flibrary%2Fmetadata%2F10');
  assert.equal(m.plexServerUrls?.[1].mediaUrl, 'https://plex.b.example#!/server/S/details?key=%2Flibrary%2Fmetadata%2F77');
  assert.equal(m.plexServerUrls?.[1].iOSPlexUrl, 'plex://preplay/?metadataKey=%2Flibrary%2Fmetadata%2F77&server=S');
  assert.equal(m.plexServerUrls?.[1].mediaUrl4k, undefined);
});
it('builds no additional url when the primary ratingKey is gone', () => {
  const m = new Media({ ratingKey: null, plexServerKeys: { 1: { ratingKey: '77' } } });
  m.setPlexUrls();
  assert.equal(m.plexServerUrls?.[1]?.mediaUrl, undefined);
});
it('ignores keys of servers that no longer exist', …);          // plexServerKeys {9:{ratingKey:'1'}} → plexServerUrls hat keinen Eintrag 9
it('setPlexServerKey reports changes', …);                      // erster Aufruf true, gleicher Aufruf false, is4k schreibt ratingKey4k
it('removePlexServerKeys nulls an emptied map', …);             // {1:{…}} → null, Rückgabe true; zweiter Aufruf false
it('resetServiceData clears per variant', …);                   // (false) lässt ratingKey4k stehen, () → null
it('round-trips plexServerKeys through the database', …);       // speichern, neu laden, deepEqual
```

- [ ] **Step 2:** `pnpm test server/entity/Media.test.ts` → FAIL.
- [ ] **Step 3:** Spalte, Helfer, URL-Aufbau und beide Migrationen (`ALTER TABLE "media" ADD "plexServerKeys" text`) schreiben.
- [ ] **Step 4:** Test → PASS; `pnpm test server/lib/scanners/plex/plex.test.ts` bleibt grün.
- [ ] **Step 5:** Commit `feat(plex): store rating keys per additional server`.

---

### Task 3: Heimatserver auf `User`

**Files:**
- Modify: `server/entity/User.ts`, `server/routes/auth.ts` (`GET /auth/me`), `src/hooks/useUser.ts`
- Create: `server/migration/sqlite/1797500000002-AddUserPlexServerId.ts`, `server/migration/postgres/1797500000002-AddUserPlexServerId.ts`
- Test: `server/routes/auth.test.ts` (ergänzen)

**Interfaces:**
- Produces: `User.plexServerId?: number | null` (`@Column({ type: 'integer', nullable: true, default: 0 })`). In `User.filteredFields` aufnehmen, damit das Feld nur mit `filter(true)` erscheint. `GET /auth/me` liefert `plexServerId` immer mit. Frontend-Typ `User` in `src/hooks/useUser.ts` bekommt `plexServerId?: number | null`.

- [ ] **Step 1: Failing tests** in `server/routes/auth.test.ts`, Block `GET /auth/me`:
  - Ein frisch angelegter User hat nach dem Laden `plexServerId === 0`.
  - `/auth/me` enthält `plexServerId: 0`; nach `plexServerId = null` in der DB enthält die Antwort `plexServerId: null` (Feld vorhanden, nicht weggelassen).
  - `user.filter()` enthält `plexServerId` nicht, `user.filter(true)` schon.
- [ ] **Step 2:** `pnpm test server/routes/auth.test.ts` → FAIL.
- [ ] **Step 3:** Spalte, Migrationen (Postgres: `ALTER TABLE "user" ADD "plexServerId" integer DEFAULT 0`; SQLite im Stil der vorhandenen Migrationen), `/auth/me`, Frontend-Typ.
- [ ] **Step 4:** Test → PASS.
- [ ] **Step 5:** Commit `feat(plex): add home plex server to users`.

---

### Task 4: Zugriffsprüfung über alle Server und Login

**Files:**
- Modify: `server/api/plextv.ts` (`checkUserAccess`), `server/lib/plexServers.ts`, `server/routes/auth.ts` (`POST /auth/plex`), `server/routes/settings/index.ts:578`, `server/routes/user/index.ts:728` (nur Signatur anpassen, Umbau folgt in Task 5)
- Test: `server/lib/plexServers.test.ts`, `server/routes/auth.test.ts`

**Interfaces:**
- Consumes: Task 1, Task 3.
- Produces:

```ts
// PlexTvAPI
public async checkUserAccess(userId: number, machineId: string): Promise<boolean>;

// server/lib/plexServers.ts
/** IDs aller Server, auf die das Plex-Konto Zugriff hat, aufsteigend (0 zuerst). Wirft nie. */
export async function getAccessiblePlexServerIds(plexAccountId: number): Promise<number[]>;
export function pickHomeServer(current: number | null | undefined, accessible: number[]): number | null;
```

Regeln:
- Ein Server ist zugänglich, wenn `plexAccountId === owner.plexId` **oder** `new PlexTvAPI(owner.plexToken).checkUserAccess(plexAccountId, machineId)` wahr ist. Besitzer wird mit `select: {id, plexId, plexToken}` geladen; fehlt er oder sein Token, zählt nur der Besitzer-Vergleich.
- Jeder Server wird in eigenem `try/catch` geprüft; Fehler → `logger.warn` mit Label `Plex Servers`, Server gilt als nicht zugänglich.
- `pickHomeServer`: ist `current` weder `null` noch `undefined` und in `accessible` enthalten → `current`; sonst `accessible[0] ?? null`.
- `POST /auth/plex`: Die bisherige Bedingung wird zu `account.id === mainUser.plexId || (account.email === mainUser.email && !mainUser.plexId) || accessible.length > 0`. Für den E-Mail-Altfall gilt `accessible = [0]`. Vor jedem `userRepository.save(user)` in diesem Zweig: `user.plexServerId = pickHomeServer(user.plexServerId, accessible)`; bei neu angelegten Usern ist `current` `undefined`.

- [ ] **Step 1: Failing tests.** `PlexTvAPI.prototype.getUsers` so mocken, dass die Antwort vom Token der Instanz abhängt (Token `tok-admin` → Freigaben für `machineId 'P'`, `tok-owner` → `'S'`).
  - `getAccessiblePlexServerIds(500)` für einen nur auf `S` freigegebenen User → `[1]`; für einen auf beiden → `[0, 1]`; für einen Unbekannten → `[]`.
  - Plex-ID des Besitzers von Server 1 → enthält `1`, auch wenn `getUsers` für `tok-owner` wirft.
  - `getUsers` wirft für `tok-owner`: User des primären Servers bekommt weiter `[0]` (Review Focus 1).
  - `ownerUserId` zeigt auf nicht existierenden User → `[0]` bzw. `[]`, kein Throw (Review Focus 2).
  - `pickHomeServer(undefined,[0,1]) === 0`, `(1,[0,1]) === 1`, `(1,[0]) === 0`, `(0,[1]) === 1`, `(null,[1]) === 1`, `(2,[]) === null`.
  - `POST /auth/plex` (in `auth.test.ts`, `PlexTvAPI.prototype.getUser` gemockt): nur auf `S` freigegeben + `newPlexLogin` an → 200, neuer User mit `plexServerId === 1`; ohne Freigabe → 403; `newPlexLogin` aus und nicht importiert → 403.
- [ ] **Step 2:** beide Testdateien → FAIL.
- [ ] **Step 3:** Implementieren; die zwei übrigen Aufrufer von `checkUserAccess` bekommen `settings.plex.machineId` als zweites Argument (dort vorher auf gesetzte `machineId` prüfen, wie die Methode es bisher tat).
- [ ] **Step 4:** Tests → PASS; `pnpm test server/api/plextv.test.ts` grün.
- [ ] **Step 5:** Commit `feat(plex): check access across all plex servers on login`.

---

### Task 5: Import über alle Server

**Files:**
- Modify: `server/lib/plexServers.ts`, `server/routes/settings/index.ts` (`GET /plex/users`), `server/routes/user/index.ts` (`POST /import-from-plex`), `seerr-api.yml`
- Test: `server/routes/user/index.test.ts`, `server/lib/plexServers.test.ts`

**Interfaces:**
- Consumes: Task 4.
- Produces:

```ts
export interface PlexShareUser {
  id: string; title: string; username: string; email: string; thumb: string;
  plexServerIds: number[];   // aufsteigend, nie leer
}
/** Freigaben aller Besitzer, über Plex-ID dedupliziert; nur User mit E-Mail und mindestens einem eingetragenen Server. */
export async function listPlexShareUsers(): Promise<PlexShareUser[]>;
```

Regeln:
- Pro Besitzer genau ein `getUsers()`-Aufruf; Zuordnung über `Server[].$.machineIdentifier`, kein `checkUserAccess` pro User. Fehler eines Besitzers werden protokolliert, die übrigen liefern weiter.
- `GET /settings/plex/users` gibt die noch nicht importierten `PlexShareUser` zurück (bisherige Felder plus `plexServerIds`), weiter nach `username` sortiert.
- `POST /user/import-from-plex` iteriert über `listPlexShareUsers()`. Neue User: `plexServerId = pickHomeServer(undefined, plexServerIds)`. Bereits vorhandene User werden wie bisher aufgefrischt und bekommen `pickHomeServer(user.plexServerId, plexServerIds)`.

- [ ] **Step 1: Failing tests:**
  - `listPlexShareUsers` führt einen User, der bei beiden Besitzern auftaucht, einmal mit `plexServerIds: [0, 1]`.
  - Import eines nur auf `S` freigegebenen Users legt ihn mit `plexServerId === 1` an.
  - Import frischt einen vorhandenen User mit `plexServerId: null` auf `1` auf; einen mit gültigem `0` lässt er bei `0`.
  - `getUsers` des zweiten Besitzers wirft → Import der User des primären Servers gelingt (201).
- [ ] **Step 2:** → FAIL.
- [ ] **Step 3:** Implementieren, `seerr-api.yml` für beide Routen um `plexServerIds` ergänzen.
- [ ] **Step 4:** → PASS.
- [ ] **Step 5:** Commit `feat(plex): import users from all plex servers`.

---

### Task 6: Routen für Zusatzserver

**Files:**
- Create: `server/routes/settings/plexServers.ts`
- Modify: `server/routes/settings/index.ts` (mounten: `settingsRoutes.use('/plex/servers', plexServerRoutes)`; Geräteliste aus `GET /plex/devices/servers` in eine Funktion ziehen), `server/api/plexapi.ts`, `server/lib/plexServers.ts`, `server/routes/user/index.ts` (`DELETE /user/:id`), `seerr-api.yml`
- Test: `server/routes/settings/plexServers.test.ts`

**Interfaces:**
- Consumes: Task 1–3.
- Produces:

```ts
// server/api/plexapi.ts — liest vom Server, schreibt keine Settings; syncLibraries() benutzt sie
public async fetchSyncedLibraries(existing: Library[]): Promise<Library[]>;

// server/routes/settings/index.ts → exportierte Hilfsfunktion, von beiden Geräte-Routen benutzt
export async function listOwnedPlexDevices(plexToken: string): Promise<PlexDevice[]>;

// server/lib/plexServers.ts
/** Löscht den Eintrag, entfernt dessen Schlüssel aus allen Media-Zeilen, setzt plexServerId betroffener User auf null. */
export async function removeAdditionalPlexServer(id: number): Promise<void>;
```

Routen (alle unter `/settings/plex/servers`, damit nur Admins):

| Route | Verhalten |
|---|---|
| `GET /` | `(AdditionalPlexServer & { owner: { id: number; displayName: string } \| null })[]` |
| `GET /devices` | Geräte des eingeloggten Admins (Form wie `/settings/plex/devices/servers`). Ohne `plexToken`: `400`, `message: 'PLEX_ACCOUNT_NOT_LINKED'` |
| `POST /` | Body `{ ip, port, useSsl?, webAppUrl? }`. Verbindung mit dem Token des eingeloggten Admins testen, `name`/`machineId` lesen, `id = nextPlexServerId()`, `ownerUserId = req.user.id`, Libraries per `fetchSyncedLibraries([])`, Besitzer bekommt `plexServerId = id`. `201` mit Eintrag. Fehler: `400 PLEX_ACCOUNT_NOT_LINKED`, `409 PLEX_SERVER_EXISTS` (machineId gleich primär oder Zusatzserver), `500 'Unable to connect to Plex.'` |
| `PUT /:id` | gleiche Felder; Test mit dem Token des **Besitzers**; `machineId` darf sich ändern, aber nicht auf eine vorhandene (`409`). `404` bei unbekannter ID |
| `DELETE /:id` | `removeAdditionalPlexServer`; `204`; `404` bei unbekannter ID |
| `POST /:id/library/sync` | `fetchSyncedLibraries(server.libraries)` mit Besitzer-Token, speichern, Libraries zurück |
| `PUT /:id/library/:libraryId` | Body `{ enabled: boolean }` (dasselbe Schema wie `libraryUpdateSchema`) |

`DELETE /user/:id` lehnt mit `400` ab, wenn der User `ownerUserId` eines Zusatzservers ist (Meldung: Server zuerst entfernen).

- [ ] **Step 1: Failing tests** (`PlexAPI.prototype.getStatus` und `getLibraries` gemockt; `getStatus` liefert je nach `baseURL` eine andere `machineIdentifier`):
  - `POST /` als Admin mit Token → 201, `id === 1`, `ownerUserId` = dieser Admin, dessen `plexServerId === 1`, Libraries übernommen und alle `enabled: false`.
  - `POST /` als Admin ohne `plexToken` → 400 `PLEX_ACCOUNT_NOT_LINKED`, nichts gespeichert.
  - `POST /` mit `machineId` des primären Servers → 409; zweimal derselbe Zusatzserver → 409.
  - `DELETE /1`: Eintrag weg; eine Media-Zeile mit `plexServerKeys {1:{ratingKey:'7'}, 2:{ratingKey:'8'}}` behält nur `2`; eine mit nur `1` hat danach `null`; User mit `plexServerId 1` hat `null`, User mit `0` bleibt `0`.
  - Nach `DELETE /1` vergibt der nächste `POST /` die ID `2`.
  - `PUT /1/library/:id` mit `{enabled:true}` schaltet nur diese Library; `{}` → 400.
  - `DELETE /user/:id` für den Besitzer eines Zusatzservers → 400 (Review Focus 2).
  - Als Nicht-Admin: `GET /` → 403 (über den Mount in `server/routes/index.ts` prüfen).
- [ ] **Step 2:** → FAIL.
- [ ] **Step 3:** Implementieren. `removeAdditionalPlexServer` lädt nur Media-Zeilen mit `plexServerKeys IS NOT NULL` und speichert nur geänderte.
- [ ] **Step 4:** → PASS; `seerr-api.yml` ergänzt; `pnpm typecheck && pnpm lint`.
- [ ] **Step 5:** Commit `feat(plex): add routes to manage additional plex servers`.

---

### Task 7: Schlüssel-Scan

**Files:**
- Modify: `server/lib/scanners/plex/index.ts`, `server/job/schedule.ts`, `server/routes/settings/index.ts` (`GET`/`POST /plex/sync`)
- Create: `server/lib/scanners/plex/keyScanner.ts`, `server/lib/scanners/plex/runner.ts`
- Test: `server/lib/scanners/plex/keyScanner.test.ts`

**Interfaces:**
- Consumes: `Media.setPlexServerKey`, `removePlexServerKeys` (Task 2), `getAdditionalPlexServer` (Task 1).
- Produces:

```ts
// server/lib/scanners/plex/index.ts — PlexScanner wird exportiert; neue Haken, Standardverhalten = bisheriges
constructor(isRecentOnly = false, scannerName = 'Plex Scan')
protected isRecentOnly: boolean;                       // bisher private
protected async getScanSource(): Promise<{
  plexToken?: string | null; plexSettings?: PlexSettings; libraries: Library[];
} | null>;                                             // null = Scan mit Warnung überspringen
protected async saveLibraryLastScan(libraryId: string, lastScan: number): Promise<void>;
protected async afterScan(): Promise<void>;            // am Ende des try-Blocks von run(), nur ohne Fehler erreicht

// server/lib/scanners/plex/keyScanner.ts
export class PlexKeyScanner extends PlexScanner {
  constructor(serverId: number, isRecentOnly: boolean);  // scannerName `Plex Key Scan (${serverId})`
}

// server/lib/scanners/plex/runner.ts
export const plexScanRunner: {
  run(recentOnly: boolean): Promise<void>;   // primär, dann je Zusatzserver nacheinander; No-op, wenn schon aktiv
  cancel(recentOnly: boolean): void;         // bricht primären und laufenden Schlüssel-Scan ab
  running(recentOnly: boolean): boolean;
};
```

Regeln für `PlexKeyScanner`:
- Überschreibt die geerbten `processMovie` und `processShow` aus `BaseScanner`; die Titel-Erkennung des `PlexScanner` bleibt unberührt und wird nicht kopiert. Die Überschreibungen rufen **nie** `super` auf.
- `processMovie(tmdbId, { ratingKey, is4k })`: vorhandene Media-Zeile `(tmdbId, MOVIE)` suchen; gibt es sie, `setPlexServerKey(serverId, ratingKey, !!is4k)` und nur bei Änderung speichern. Keine Zeile → nichts tun.
- `processShow(tmdbId, _tvdbId, seasons, { ratingKey })`: Zeile `(tmdbId, TV)` suchen; `ratingKey` setzen, wenn irgendeine Staffel `episodes > 0` hat, `ratingKey4k`, wenn irgendeine `episodes4k > 0` hat.
- Schreibzugriffe auf dieselbe Zeile über `this.asyncLock` serialisieren, wie es `BaseScanner` tut.
- `getScanSource`: Besitzer mit Token laden; fehlt Server, Besitzer oder Token → `null`. Sonst `plexSettings` aus dem Eintrag (als `PlexSettings` geformt) und dessen aktivierte Libraries.
- `saveLibraryLastScan` schreibt in `settings.plexServers[…].libraries`.
- Im vollen Lauf merkt sich der Scanner die IDs aller gefundenen Media-Zeilen; `afterScan` entfernt `plexServerKeys[serverId]` aus allen anderen Zeilen. Im „kürzlich hinzugefügt“-Lauf räumt `afterScan` nichts auf.
- Bekannte Kosten, bewusst akzeptiert: Der Lauf macht dieselben TMDB- und Plex-Abfragen wie der primäre Scan.

`runner.run`: `await plexFullScanner.run()` bzw. `plexRecentScanner.run()`, danach für jeden Eintrag in `settings.plexServers` einen `PlexKeyScanner` in eigenem `try/catch`. `schedule.ts` und `POST /settings/plex/sync` rufen den Runner statt der Scanner; `GET /settings/plex/sync` liefert `{ ...plexFullScanner.status(), running: plexScanRunner.running(false) }`.

- [ ] **Step 1: Failing tests** (Mock-Aufbau wie in `plex.test.ts`; `PlexAPI`-Methoden liefern je nach `baseURL` andere Inhalte):
  - Film existiert als Media-Zeile (vom primären Scan, `ratingKey '10'`, Status `AVAILABLE`); Schlüssel-Scan für Server 1 findet ihn als `ratingKey '77'` → `plexServerKeys` ist `{1:{ratingKey:'77'}}`; `ratingKey`, `plexRatingKeys`, `status`, `updatedAt`-unabhängige Felder unverändert.
  - Film ohne Media-Zeile → nach dem Lauf existiert weiter keine Zeile für diese `tmdbId`.
  - 4K-Film bei aktiviertem 4K-Radarr → `ratingKey4k` gesetzt, `ratingKey` nicht.
  - Serie mit Standard-Episoden → `ratingKey` gesetzt; Staffeln und `status` der Zeile unverändert.
  - Voller Lauf: Zeile A wird gefunden, Zeile B hat einen alten Schlüssel für Server 1 und wird nicht gefunden → B verliert ihn, ein Schlüssel für Server 2 auf B bleibt.
  - „Kürzlich hinzugefügt“-Lauf entfernt B's Schlüssel nicht.
  - `getLibraryContents` wirft im vollen Lauf → kein Schlüssel wird entfernt (Review Focus 5).
  - Besitzer ohne Token → Lauf endet ohne Fehler und ohne Plex-Aufruf (Review Focus 2).
  - `plexScanRunner.run(false)`: Schlüssel-Scan von Server 1 wirft → der von Server 2 läuft trotzdem; primärer Scan lief vorher.
  - `lastScan` der Library steht nach dem Recent-Lauf im Eintrag des Zusatzservers, `settings.plex.libraries` ist unverändert.
- [ ] **Step 2:** → FAIL.
- [ ] **Step 3:** Haken in `PlexScanner` einziehen (bestehendes Verhalten in die Standard-Implementierungen verschieben), `PlexKeyScanner` und Runner schreiben, Aufrufer umstellen.
- [ ] **Step 4:** neue Tests → PASS; `pnpm test server/lib/scanners/plex/plex.test.ts` und `pnpm test server/lib/availabilitySync.test.ts` unverändert grün.
- [ ] **Step 5:** Commit `feat(plex): scan additional servers for rating keys`.

---

### Task 8: Links im Frontend

**Files:**
- Create: `src/utils/plexServerUrls.ts`, `src/utils/plexServerUrls.test.ts`
- Modify: `src/hooks/useDeepLinks.ts`, `src/components/MovieDetails/index.tsx` (180, 1124), `src/components/TvDetails/index.tsx` (183), `src/components/RequestCard/index.tsx` (74, 258), `src/components/RequestList/RequestItem/index.tsx` (79, 400), `src/components/IssueDetails/index.tsx` (95, 374, 422, 640, 687)

**Interfaces:**
- Consumes: `plexServerUrls` auf Media-Antworten (Task 2), `user.plexServerId` (Task 3).
- Produces:

```ts
export interface PlexUrlSet { mediaUrl?: string; mediaUrl4k?: string; iOSPlexUrl?: string; iOSPlexUrl4k?: string }
export function selectPlexUrls(
  media: PlexUrlSet & { plexServerUrls?: Record<number, PlexUrlSet> },
  plexServerId: number | null | undefined
): PlexUrlSet;
// useDeepLinks: zusätzliches optionales Prop `plexServerUrls`; Rückgabe unverändert { mediaUrl, mediaUrl4k }
```

Regeln: `undefined` oder `0` → die vier primären Felder; `null` → `{}`; `n > 0` → `media.plexServerUrls?.[n] ?? {}`. `useDeepLinks` ruft `selectPlexUrls` mit `useUser().user?.plexServerId` und wendet danach die bestehende iOS-Logik an. Bei anderem `mediaServerType` als Plex bleibt alles wie bisher.

- [ ] **Step 1: Failing tests** in `src/utils/plexServerUrls.test.ts`:

```ts
const media = { mediaUrl: 'P', mediaUrl4k: 'P4', iOSPlexUrl: 'iP',
  plexServerUrls: { 1: { mediaUrl: 'S', iOSPlexUrl: 'iS' } } };
assert.deepEqual(selectPlexUrls(media, 0).mediaUrl, 'P');
assert.deepEqual(selectPlexUrls(media, undefined).mediaUrl4k, 'P4');
assert.deepEqual(selectPlexUrls(media, 1), { mediaUrl: 'S', iOSPlexUrl: 'iS' });
assert.deepEqual(selectPlexUrls(media, 2), {});      // Server unbekannt → kein Ausweichen
assert.deepEqual(selectPlexUrls(media, null), {});   // kein Heimatserver
assert.deepEqual(selectPlexUrls({ mediaUrl: 'P' }, 1), {});
```

- [ ] **Step 2:** `pnpm test src/utils/plexServerUrls.test.ts` → FAIL.
- [ ] **Step 3:** Util und Hook schreiben. Alle Aufrufer reichen `plexServerUrls` der jeweiligen Media-Daten durch. Die Stellen, die bisher direkt auf `issueData.media.mediaUrl`/`mediaUrl4k` bzw. in `MovieDetails:1124` auf die Rohdaten prüfen, prüfen stattdessen das Ergebnis des Hooks.
- [ ] **Step 4:** Test → PASS; `pnpm typecheck:client && pnpm lint`. `grep -rn "\.mediaUrl" src/components` zeigt keine Bedingung mehr, die an `useDeepLinks` vorbeigeht (Tautulli- und Jellyfin-Stellen ausgenommen).
- [ ] **Step 5:** Commit `feat(plex): link to the user's home plex server`.

---

### Task 9: Einstellungs-UI „Weitere Plex-Server“

**Files:**
- Create: `src/components/Settings/SettingsPlexServers/index.tsx`, `src/components/Settings/SettingsPlexServers/PlexServerModal.tsx`
- Modify: `src/components/Settings/SettingsPlex.tsx` (Abschnitt unter dem bestehenden Server-Formular einhängen, nicht bei `isSetupSettings`), `src/i18n/locale/en.json`, `src/i18n/locale/de.json`

**Interfaces:**
- Consumes: Routen aus Task 6.
- Produces: `<SettingsPlexServers />` ohne Props.

Verhalten:
- Liste per SWR von `/api/v1/settings/plex/servers`; pro Eintrag Name, Besitzer (`owner.displayName`, bei `null` ein Warnhinweis), Anzahl aktivierter Libraries, Aktionen „Libraries synchronisieren“, „Bearbeiten“, „Entfernen“ (mit Bestätigung; Text nennt, dass Links und Heimatserver der betroffenen User entfallen).
- „Server hinzufügen“ öffnet `PlexServerModal`: lädt `/servers/devices`; bei `PLEX_ACCOUNT_NOT_LINKED` zeigt das Modal statt des Formulars den Hinweis, zuerst im eigenen Profil das Plex-Konto zu verknüpfen, mit Link dorthin. Sonst Server-Vorauswahl wie im bestehenden Formular (Dropdown füllt `ip`, `port`, `useSsl`), dazu `webAppUrl`. `409` → Meldung „Server ist bereits eingetragen“.
- Unter jedem Eintrag die Library-Schalter, nach dem Muster der bestehenden Library-Liste in `SettingsPlex.tsx` (`LibraryItem` wiederverwenden).
- Aufbau und Formik/`Modal`/`Button`-Bausteine wie in `src/components/Settings/SettingsServices.tsx` und `RadarrModal`.

- [ ] **Step 1:** Komponenten schreiben und einhängen.
- [ ] **Step 2:** `pnpm i18n:extract`; deutsche Texte in `de.json` nachtragen.
- [ ] **Step 3:** `pnpm typecheck:client && pnpm lint` → ohne Fehler.
- [ ] **Step 4:** Von Hand in `pnpm dev` prüfen: Abschnitt erscheint in den Plex-Einstellungen, nicht im Setup; Hinzufügen ohne verknüpftes Plex-Konto zeigt den Hinweis. Ergebnis im Commit-Text oder Übergabebericht festhalten, auch wenn mangels zweitem Server nur der Hinweis-Pfad prüfbar war.
- [ ] **Step 5:** Commit `feat(plex): settings ui for additional plex servers`.

---

### Task 10: Heimatserver verwalten und Import-Dialog

**Files:**
- Modify: `server/routes/user/usersettings.ts` (`GET`/`POST /main`), `server/interfaces/api/userSettingsInterfaces.ts` (`UserSettingsGeneralResponse`), `seerr-api.yml`, `src/components/UserProfile/UserSettings/UserGeneralSettings/index.tsx`, `src/components/UserList/PlexImportModal.tsx`, `src/i18n/locale/en.json`, `de.json`
- Test: `server/routes/user/usersettings.test.ts`

**Interfaces:**
- Consumes: Task 1, 3, 5, 6.
- Produces: `UserSettingsGeneralResponse.plexServerId?: number | null`.

Regeln:
- `GET /user/:id/settings/main` liefert `plexServerId`.
- `POST …/main` übernimmt `plexServerId` nur, wenn der Aufrufer `Permission.ADMIN` hat und das Feld im Body vorhanden ist. Erlaubte Werte: `null`, `0`, oder die ID eines vorhandenen Zusatzservers; sonst `400`. Nicht-Admins: Feld wird stillschweigend ignoriert.
- UI: In den allgemeinen User-Einstellungen ein Select „Plex-Server“ (primärer Servername, Zusatzserver, „Keiner“), sichtbar nur für Admins, nur bei Plex-Usern und nur, wenn `/settings/plex/servers` mindestens einen Eintrag liefert.
- `PlexImportModal`: pro User die Namen der Server aus `plexServerIds` als kleine Zusatzzeile, nur wenn Zusatzserver existieren.

- [ ] **Step 1: Failing tests** in `usersettings.test.ts`:
  - Admin setzt `plexServerId: 1` bei vorhandenem Server 1 → gespeichert, `GET` liefert `1`.
  - Admin setzt `null` → gespeichert als `null`.
  - Admin setzt `5` (nicht vorhanden) → 400, Wert unverändert.
  - User setzt bei sich selbst `plexServerId: 1` → 200, Wert bleibt `0`.
  - Body ohne `plexServerId` lässt den Wert unverändert.
- [ ] **Step 2:** → FAIL.
- [ ] **Step 3:** Backend, dann UI; `pnpm i18n:extract`, `de.json`.
- [ ] **Step 4:** Tests → PASS; `pnpm typecheck && pnpm lint`.
- [ ] **Step 5:** Commit `feat(plex): manage home plex server per user`.

---

### Task 11: Abnahme

**Files:**
- Create: `docs/using-seerr/plex/multiple-servers.md` (kurze Anleitung: Admin-Konto für den zweiten Besitzer anlegen, Plex verknüpfen, Server hinzufügen, Libraries wählen, Scan, Import), im Stil der vorhandenen Seiten in diesem Ordner.

- [ ] **Step 1:** `pnpm test` → alles grün. `pnpm typecheck && pnpm lint` → ohne Fehler. `pnpm build` → läuft durch.
- [ ] **Step 2:** Spec-Abschnitt „Abnahme“ Punkt für Punkt durchgehen und zu jedem Punkt den Test (Datei und Name) oder die manuelle Prüfung notieren. Fehlt einer, den Test in der zuständigen Aufgabe nachziehen.
- [ ] **Step 3:** Mit frischer SQLite-DB starten (`pnpm dev`), Migrationen laufen durch; mit einer Kopie einer bestehenden `config/` starten und prüfen, dass Einstellungen und Plex-Links unverändert sind.
- [ ] **Step 4:** Anleitung schreiben. Commit `docs(plex): document multiple plex servers`.
- [ ] **Step 5:** Übergabebericht: was automatisch geprüft ist, was nur von Hand, und was ohne echten zweiten Plex-Server nicht prüfbar war (echter Login eines Fremd-Users, echter Schlüssel-Scan, Klick auf den Link).
