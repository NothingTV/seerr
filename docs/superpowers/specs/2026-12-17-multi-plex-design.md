# Mehrere Plex-Server in Seerr (Fork)

Stand: 2026-12-17. Projekt 1 von 2. Projekt 2 (Tracearr als zusätzliche
Watch-Daten-Quelle neben Tautulli) bekommt ein eigenes Design und ist hier
nicht enthalten.

## Absicht

Zwei Plex-Server gehören zwei verschiedenen Personen (zwei Plex-Konten).
Beide Server zeigen auf denselben zusammengelegten Speicher und haben
dieselben Inhalte, aber eigene Libraries mit anderen Namen. Sonarr und
Radarr sind gemeinsame Instanzen. Die Server sollen getrennt bleiben.

Eine gemeinsame Seerr-Instanz soll den Usern beider Server dienen: Sie
melden sich mit Plex an, stellen Anfragen und melden Probleme. Der Button
„Auf Plex wiedergeben“ muss jeden User auf **seinen** Server führen.

## Ziele

1. Neben dem bestehenden Plex-Server lassen sich weitere Plex-Server
   eintragen, jeder mit dem Plex-Konto seines Besitzers.
2. Plex-Login und User-Import funktionieren für User aller eingetragenen
   Server.
3. Jeder User hat einen Heimatserver. Plex-Links (Web und iOS) zeigen auf
   den Heimatserver, mit dessen `machineId`, dessen Web-App-URL und dessen
   `ratingKey` für den Titel.
4. Eine Installation mit nur einem Server verhält sich exakt wie bisher.

## Nicht-Ziele

- Unterschiedliche Inhalte pro Server oder Verfügbarkeit pro Server. Was
  „verfügbar“ ist, bestimmt allein der primäre Server.
- Den primären Server nachträglich tauschen.
- Mehrere Jellyfin- oder Emby-Server, oder Plex gemischt mit Jellyfin.
- Anfragen je nach Server an andere Sonarr-/Radarr-Instanzen leiten.
- Plex-Home-Profile (dazu gibt es Upstream-Branches, die wir nicht anfassen).
- Tautulli ändern. Es bleibt wie es ist und kennt nur den primären Server.
- Upstream-Tauglichkeit des Features.

## Anti-Ziele

- Ein User bekommt einen Link auf einen Server, auf den er keinen Zugriff hat.
- Der Umbau macht Upstream-Merges dauerhaft teuer. Bestehende Strukturen
  werden deshalb ergänzt, nicht umgebaut.
- Ein abgelaufenes Token oder ein nicht erreichbarer Zusatzserver legt Login
  oder Scan für die anderen Server lahm.

## Rahmenbedingungen

- Fork von `seerr-team/seerr`, Arbeit auf einem eigenen Branch ab `develop`.
- Zwei Datenbanken: jede Schemaänderung braucht eine Migration unter
  `server/migration/sqlite` und `server/migration/postgres`.
- Neue oder geänderte Routen müssen in `seerr-api.yml` stehen.
- Neue UI-Texte über `pnpm i18n:extract`; Englisch und Deutsch pflegen.
- Heute gilt überall: Der Admin ist User `id: 1`, und sein Plex-Token wird
  für alle Zugriffe auf Server und plex.tv benutzt.

## Ansätze

Die Grundform (Serverliste mit primärem Server, Heimatserver pro User) stand
nach dem Gespräch fest. Offen war, wie der Wiedergabe-Link für User des
zweiten Servers zustande kommt, denn ein `ratingKey` gilt nur auf einem
Server.

1. **Alle Server scannen, Schlüssel pro Server speichern.** Exakte Links,
   sofort verfügbar; kostet eine Schemaänderung und einen Scanner, der über
   Server läuft. **Gewählt (Betreiber, 2026-12-17)**, weil nur so der Button für
   beide Usergruppen gleich gut funktioniert.
2. **Nur primär scannen, beim Klick auf dem Heimatserver nachschlagen.**
   Keine Schemaänderung, aber jeder Klick hängt an einer Live-Abfrage, und
   die Trefferquote der Suche ist unbewiesen. Verworfen.
3. **Serverneutraler Link auf die Plex-Discover-Seite.** Am billigsten, aber
   der User landet nicht im Player. Verworfen.

## Entwurf

Alles in diesem Abschnitt ist, wo nicht anders vermerkt, **meine Festlegung**
(Claude), nicht etwas, das der Betreiber im Einzelnen entschieden hat.

### Einstellungen

`settings.plex` bleibt unverändert und **ist** der primäre Server. Neu
daneben: `settings.plexServers: AdditionalPlexServer[]`, Standard `[]`.

```ts
interface AdditionalPlexServer {
  id: number;          // stabil, ab 1 vergeben, wird nie wiederverwendet
  name: string;        // vom Server gelesen, wie beim primären
  machineId: string;   // vom Server gelesen
  ip: string;
  port: number;
  useSsl?: boolean;
  webAppUrl?: string;
  libraries: Library[];
  ownerUserId: number; // Seerr-User, dessen Plex-Token für diesen Server gilt
}
```

Grund für das Nebeneinander statt eines Arrays für alles: Scanner,
Availability-Sync, Tautulli und Setup lesen `settings.plex` und bleiben so
unangetastet. Eine Settings-Migration ist nicht nötig, das neue Feld hat
einen Standardwert.

Das Besitzer-Token liegt nicht in den Einstellungen, sondern wie beim Admin
in `User.plexToken` des Besitzers. Damit greift der bestehende
Token-Refresh-Job ohne Änderung, und das Token taucht in keiner
Settings-Antwort auf.

### Server hinzufügen

In den Plex-Einstellungen, unter dem bestehenden Formular, ein Abschnitt
„Weitere Server“ nach dem Muster der Radarr-/Sonarr-Listen:

```
Weitere Plex-Server
┌──────────────────────────────────────────────────────┐
│ Kollegen-Plex   Besitzer: kollege@…   3 Libraries    │
│ [Libraries synchronisieren] [Bearbeiten] [Entfernen] │
└──────────────────────────────────────────────────────┘
[+ Server hinzufügen]
```

Ein Server wird immer für das Plex-Konto des **gerade eingeloggten Admins**
angelegt, mit dessen bereits gespeichertem Token. Es gibt keinen
Plex-Anmeldedialog für ein fremdes Konto innerhalb einer Admin-Sitzung, weil
der Dialog im Browser des Admins dessen eigenes Konto zurückgeben kann.

Der Besitzer des zweiten Servers braucht deshalb ein eigenes Admin-Konto in
Seerr mit verknüpftem Plex-Konto. Der Weg dorthin nutzt nur Vorhandenes:
Der Betreiber legt ihn als lokalen User mit Admin-Rechten an (oder importiert ihn,
falls er auf dem primären Server freigegeben ist), er meldet sich an und verknüpft
in seinem Profil sein Plex-Konto. **Vom Betreiber bestätigt (2026-12-17).**

Ablauf von „Server hinzufügen“:

1. Der eingeloggte Admin braucht ein verknüpftes Plex-Konto mit Token, sonst
   erklärt der Dialog, dass er es zuerst im Profil verknüpfen muss.
2. Auswahl aus den Servern, die diesem Konto gehören (wie die bestehende
   Server-Vorauswahl), dazu Adresse, SSL und Web-App-URL.
3. Speichern prüft die Verbindung und liest `name` und `machineId`. Eine
   `machineId`, die schon eingetragen ist (primär oder zusätzlich), wird
   abgelehnt. `ownerUserId` ist der eingeloggte Admin; das darf auch User 1
   sein, falls ihm ein zweiter Server gehört.
4. Libraries synchronisieren und auswählen, wie beim primären Server.

Nur Admins dürfen das. Während des Setup-Assistenten erscheint der Abschnitt
nicht.

**Entfernen** löscht den Eintrag, entfernt dessen Schlüssel aus allen
Media-Zeilen und setzt den Heimatserver der betroffenen User auf „keiner“ (`null`).
User-Konten werden nicht gelöscht. Beim nächsten Plex-Login wird der
Heimatserver neu bestimmt.

### Zugriff: Login und Import

`PlexTvAPI.checkUserAccess` bekommt die zu prüfende `machineId` als
Parameter, statt sie aus den Einstellungen zu lesen.

Beim Plex-Login wird der Zugriff der Reihe nach geprüft: zuerst der primäre
Server mit dem Admin-Token wie bisher, dann jeder Zusatzserver mit dem Token
seines Besitzers. Ein Server gilt außerdem als zugänglich, wenn das
anmeldende Konto dessen Besitzer ist. Der erste Treffer genügt für den
Zugang. Schlägt die Prüfung eines Servers fehl (Token ungültig, plex.tv
antwortet nicht), wird das protokolliert und als „kein Zugriff über diesen
Server“ gewertet.

`main.newPlexLogin` gilt unverändert für alle Server.

Der Import (`GET /settings/plex/users`, `POST /user/import-from-plex`) führt
die Freigabelisten aller Besitzer zusammen, dedupliziert über die Plex-ID und
liefert pro User die Server mit, auf die er Zugriff hat. Der Import-Dialog
zeigt den Server als zusätzliche Angabe.

### Heimatserver

Neue Spalte `User.plexServerId` (Integer, nullable, Standard `0`). `0`
bedeutet primärer Server, eine positive Zahl die `id` eines Zusatzservers,
`null` bedeutet „keiner“. Durch den Standardwert stehen alle bestehenden
User nach der Migration auf dem primären Server. „Keiner“ ist ein echter
Zustand: Ein solcher User bekommt keine Plex-Links.

- Gesetzt wird sie beim Import und bei jedem Plex-Login, **wenn** der
  bisherige Wert auf keinen Server mehr zeigt, auf den der User Zugriff hat,
  oder der User neu ist.
- Hat ein User Zugriff auf mehrere Server, gewinnt der primäre, danach die
  niedrigste `id`.
- Admins können den Heimatserver in den User-Einstellungen umstellen, sobald
  mindestens ein Zusatzserver existiert. Sonst ist das Feld unsichtbar.
- Der Besitzer eines Zusatzservers hat diesen als Heimatserver.
- Das Feld wird an den eingeloggten User selbst und an Admins ausgeliefert.

### Scan

Der primäre Scan bleibt unverändert und bestimmt allein Status und
Verfügbarkeit.

Danach läuft im selben Job (voller Scan und „kürzlich hinzugefügt“) je
Zusatzserver ein **Schlüssel-Scan** über dessen aktivierte Libraries, mit dem
Token des Besitzers. Er benutzt dieselbe Titel-Erkennung wie der primäre
Scanner (TMDB-/TVDB-Zuordnung, Hama, 4K-Erkennung) und trägt den gefundenen
`ratingKey` bei der passenden, **bereits vorhandenen** Media-Zeile ein. Er
legt keine Media-Zeilen an und ändert weder Status noch Staffeln noch die
bestehenden Felder `ratingKey`, `ratingKey4k`, `plexRatingKeys`.

`lastScan` wird pro Library des Zusatzservers in dessen Eintrag geführt. Ein
Fehler bei einem Zusatzserver bricht weder den primären Scan noch die anderen
Server ab.

### Speicherung der Schlüssel

Neue Spalte auf `Media`, nach dem Vorbild von `plexRatingKeys` (JSON als
Text, nullable):

```ts
plexServerKeys: { [serverId: number]: { ratingKey?: string; ratingKey4k?: string } } | null
```

Eine JSON-Spalte statt einer eigenen Tabelle, weil die Werte nur zusammen mit
der Media-Zeile gelesen und nie gesucht werden und so kein zusätzlicher Join
in jede Media-Abfrage kommt. (Im Gespräch hatte ich „neue Tabelle“ gesagt;
das ist die schlankere Form derselben Entscheidung.)

Aufräumen, ohne den Availability-Sync anzufassen (der setzt
`ratingKey`/`ratingKey4k` direkt auf `null` und ruft `resetServiceData`
nicht auf):

- Ein **voller** Schlüssel-Scan ist für seinen Server maßgeblich: Nach dem
  Durchlauf werden die Schlüssel dieses Servers aus allen Media-Zeilen
  entfernt, die in diesem Durchlauf nicht gefunden wurden. Bricht der
  Durchlauf mit einem Fehler ab, wird nichts entfernt.
- `Media.resetServiceData` leert die Spalte zusätzlich mit, nach denselben
  Regeln wie `ratingKey`/`ratingKey4k`.
- Für die Zeit dazwischen greift die Regel unter „Links“.

### Links

`Media` baut die Plex-URLs heute beim Laden und ohne Kenntnis des
anfragenden Users. Das bleibt so: `mediaUrl`, `mediaUrl4k`, `iOSPlexUrl`,
`iOSPlexUrl4k` zeigen weiter auf den primären Server. Zusätzlich liefert
`Media` ein nicht gespeichertes Feld:

```ts
plexServerUrls?: {
  [serverId: number]: {
    mediaUrl?: string; mediaUrl4k?: string;
    iOSPlexUrl?: string; iOSPlexUrl4k?: string;
  }
}
```

gebaut aus `plexServerKeys` und `machineId`/`webAppUrl` des jeweiligen
Servers. Ein Eintrag für die Standard-Variante entsteht nur, wenn auch der
primäre `ratingKey` gesetzt ist, einer für 4K nur mit gesetztem
`ratingKey4k`. Weil beide Server dieselben Inhalte haben, verschwindet der
Link damit für alle User, sobald der Availability-Sync einen Titel als
entfernt erkennt. Der Hook `useDeepLinks` wählt anhand von `plexServerId` des
eingeloggten Users. Alle Stellen, die Plex-Links zeigen, gehen bereits über
diesen Hook oder werden darauf umgestellt.

Hat der Heimatserver des Users für einen Titel (noch) keinen Schlüssel, oder
hat der User keinen Heimatserver, gibt es **keinen** Wiedergabe-Button. Es wird nicht auf den primären Server
ausgewichen, weil der Link dort für diesen User ins Leere liefe.

Der „In Tautulli öffnen“-Link und alle Watch-Daten bleiben beim primären
Server.

### Was sich nicht ändert

Watchlist-Sync und Token-Refresh laufen pro User über plex.tv und brauchen
keinen Serverbezug. Availability-Sync, Setup-Assistent, Anfragen, Probleme
und Benachrichtigungen bleiben, wie sie sind.

## Abnahme

- Bestehende Installation ohne Zusatzserver: Login, Import, Scan und Links
  unverändert; `pnpm test`, `pnpm typecheck` und `pnpm lint` laufen durch.
- Ein User, der nur auf dem Zusatzserver freigegeben ist, kann sich anmelden
  (bei aktivem `newPlexLogin`) bzw. importiert werden und bekommt diesen als
  Heimatserver.
- Ein User ohne Freigabe auf irgendeinem eingetragenen Server wird abgelehnt.
- Nach einem Scan führt „Auf Plex wiedergeben“ für einen User des
  Zusatzservers auf dessen `machineId`, Web-App-URL und `ratingKey`; für
  einen User des primären Servers ist der Link derselbe wie vorher.
- Ungültiges Besitzer-Token: User des primären Servers können sich weiter
  anmelden, der primäre Scan läuft durch.
- Ein auf beiden Servern gelöschter Titel hat nach dem Availability-Sync für
  niemanden mehr einen Wiedergabe-Button.
- Tests für die Zugriffsprüfung über mehrere Server, die Wahl des
  Heimatservers, den Schlüssel-Scan (legt nichts an, ändert keinen Status)
  und den Link-Aufbau.

## Dem Umsetzenden überlassen

- Routenzuschnitt für die Zusatzserver (Vorschlag: `/settings/plex/servers`
  analog zu Radarr/Sonarr) und die genaue Form in `seerr-api.yml`.
- Ob der Schlüssel-Scan eine Unterklasse, ein Modus oder eine eigene Klasse
  neben dem Plex-Scanner wird, solange die Titel-Erkennung nicht dupliziert
  wird.
- Aufteilung der UI-Komponenten und die Texte.
- Anzeige des Scan-Fortschritts für Zusatzserver.
