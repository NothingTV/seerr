# Tracearr als Quelle für Wiedergabedaten — Entwurf

Stand: 2026-12-17. Baut auf dem Multi-Plex-Umbau auf
(`docs/superpowers/specs/2026-12-17-multi-plex-design.md`).

## Worum es geht

Seerr zeigt Wiedergabedaten heute nur aus Tautulli. Ein Tautulli kennt genau
einen Plex-Server. Seit dem Multi-Plex-Umbau hängen an einer Seerr-Instanz
zwei Plex-Server mit denselben Inhalten; Tautulli sieht davon nur den
primären. Tracearr kennt beide Server und lässt sich per TMDB-Nummer fragen.

Seerr soll Tracearr als zweite, wahlweise Quelle bekommen: an den drei
Stellen, an denen heute Tautulli-Daten stehen, und zusätzlich als Reihe
„Beliebt bei uns“ auf der Startseite.

## Ziele

1. Tracearr lässt sich in den Einstellungen eintragen und testen.
2. Ist Tracearr eingetragen, kommen die Wiedergabedaten am Titel
   (Seitenleiste „Manage“) von dort, zusammengezählt über alle Server.
3. Ist Tracearr eingetragen, kommen Wiedergabezahl und „Zuletzt gesehen“ im
   Nutzerprofil von dort.
4. Auf der Startseite gibt es die Reihe „Beliebt bei uns“ mit den
   meistgesehenen Filmen und Serien der letzten 30 Tage.
5. Am Titel gibt es einen Link „In Tracearr öffnen“.

## Nicht-Ziele

- Tautulli entfernen oder verändern. Der Tautulli-Code bleibt, wie er ist.
- Daten aus Tautulli und Tracearr mischen.
- Wiedergabedaten in Seerrs Datenbank speichern. Keine neue Spalte, keine
  Migration.
- Laufende Streams, Serverzustand, Verstöße, „angefragt, aber nie gesehen“.
  Das zeigt Tracearr selbst.
- Änderungen an Tracearr.
- Zuordnung von Jellyfin- oder Emby-Nutzern. Abgeglichen wird nur über
  Plex-Konten.
- Aufschlüsselung pro Server oder getrennte 4K-Zahlen.
- Eine „Alle anzeigen“-Seite für die Reihe.

## Anti-Ziele

Auch wenn alles andere funktioniert, wäre der Umbau gescheitert, wenn:

- eine Seite hängt oder mit Fehler endet, weil Tracearr langsam oder nicht
  erreichbar ist;
- jemand ohne Admin-Recht sieht, wer einen Titel gesehen hat;
- der API-Schlüssel an Nicht-Admins ausgeliefert wird;
- sich Seerr ohne eingetragenes Tracearr anders verhält als vorher.

## Rahmenbedingungen

- Der Fork soll Upstream-Updates weiter leicht aufnehmen. Bestehende
  Dateien werden so wenig wie möglich verändert, Neues kommt in neue
  Dateien.
- Tracearrs öffentliche Schnittstelle: Basis `/api/v2/public`, Kopfzeile
  `Authorization: Bearer <Schlüssel>`. Der Schlüssel gehört dem Besitzer
  der Tracearr-Instanz und hat keine abgestuften Rechte. Standardlimit
  240 Anfragen pro Minute. Die vollständige Beschreibung steht in
  `apps/server/src/routes/publicV2.openapi.ts` im Tracearr-Checkout
  (Stand 889c9111, 2026-12-16).
- Seerrs Tests laufen mit `node:test` und `supertest`.

## Wege

**A — Live abfragen, kurz zwischenspeichern (gewählt).** Seerr fragt
Tracearr beim Seitenaufruf und merkt sich die Antwort kurz im
Arbeitsspeicher. So arbeitet auch die Tautulli-Anbindung. Keine
Datenbankänderung, wenig Berührung mit Upstream-Code. Ist Tracearr nicht
erreichbar, bleiben die Stellen leer.

**B — Regelmäßig abgleichen und in Seerr speichern.** Ein Hintergrundjob
legt die Daten in Seerrs Datenbank ab. Seiten laden unabhängig von
Tracearr, dafür neue Tabellen, Migrationen für SQLite und Postgres und
deutlich mehr Code.

Gewählt wurde A: Die Daten sind Beiwerk für Admins und eine
Startseiten-Reihe; eine zweite Datenhaltung lohnt dafür nicht.

## Entwurf

### Einstellungen

Neuer Block `settings.tracearr` mit `url`, `apiKey` und `externalUrl`,
anfangs leer. `url` ist die Adresse, über die Seerr Tracearr erreicht,
`externalUrl` die Adresse für Links im Browser; fehlt sie, wird `url`
genommen.

Tracearr gilt als eingetragen, wenn `url` und `apiKey` gesetzt sind.

Routen `GET` und `POST /api/v1/settings/tracearr`, nur für Admins. Beim
Speichern mit gesetzter Adresse prüft Seerr die Verbindung mit
`GET /servers`, und zwar mit den neuen Werten, bevor sie übernommen
werden. Schlägt das fehl, bleiben die alten Einstellungen unverändert,
auch im Arbeitsspeicher, und die Antwort lautet „Unable to connect to
Tracearr.“. Mit leerer Adresse wird ohne Prüfung gespeichert; so trägt man
Tracearr wieder aus. Nach jedem Speichern werden die Zwischenspeicher
geleert.

Das weicht bewusst von der Tautulli-Route ab: Die übernimmt die Werte vor
der Prüfung und speichert eine geleerte Adresse nicht.

Die Oberfläche bekommt unter Einstellungen → Plex einen Abschnitt
„Tracearr“ direkt unter Tautulli, mit den drei Feldern und einem
Speichern-Knopf, der zugleich testet.

Der Block darf nicht in den öffentlichen Einstellungen landen. Die
Oberfläche braucht auch keinen Hinweis, ob Tracearr eingetragen ist: Alle
Stellen richten sich nach den Antworten der Routen.

### Anbindung an Tracearr

Eine neue Datei `server/api/tracearr.ts` kapselt die Aufrufe:

| Zweck | Aufruf |
|---|---|
| Verbindung prüfen | `GET /servers` |
| Zahlen zum Titel | `GET /media/{ref}/stats` |
| Zuschauer zum Titel | `GET /media/{ref}/watchers` (Fenster `all_time`) |
| Nutzerliste | `GET /users`, alle Seiten, `pageSize=100` |
| Zahlen zum Nutzer | `GET /users/{id}/stats` |
| Verlauf des Nutzers | `GET /users/{id}/history`, `pageSize=100` |
| Serie zu einer Episode | `GET /media/{id}` |
| Meistgesehen | `GET /top-media` |

Jeder Aufruf hat ein Zeitlimit von 5 Sekunden. Zwischengespeichert wird im
Arbeitsspeicher: Titel- und Nutzerdaten 5 Minuten, die Nutzerzuordnung
60 Minuten, die Liste der meistgesehenen Titel 15 Minuten.

Antwortet Tracearr nicht (Zeitlimit, Verbindungsfehler, 5xx), gilt es für
60 Sekunden als nicht erreichbar. In dieser Zeit schlagen alle Aufrufe
sofort fehl, ohne Tracearr zu fragen. So wartet höchstens ein Seitenaufruf
pro Minute auf das Zeitlimit. Ein 404 zu einem unbekannten Titel zählt
nicht als Ausfall.

Ein Titel wird über TMDB angesprochen: Filme als `movie:tmdb:<id>`, Serien
als `show:tmdb:<id>`. Antwortet Tracearr bei einer Serie mit 404 und kennt
Seerr eine TVDB-Nummer, folgt ein zweiter Versuch mit `show:tvdb:<id>`.

### Nutzerzuordnung

Tracearr kennt Personen als „Identitäten“ mit eigener ID und kann nicht
nach Plex-Konto suchen. Seerr holt deshalb die ganze Nutzerliste und baut
daraus eine Zuordnung zwischen Tracearr-Identität und Plex-Konto-ID.

Eine Identität gehört zu einem Seerr-Nutzer, wenn eine dieser Regeln
greift. Die frühere Regel hat Vorrang:

1. `plexId` des Nutzers ist gleich `plex_account_id` der Identität.
2. `plexId` ist gleich der `external_user_id` eines ihrer Plex-Konten, das
   nicht entfernt wurde (`removed_at` leer).
3. `plexId` ist gleich der `external_user_id` eines entfernten Plex-Kontos.
4. Besitzer-Regel: Die Identität hat ein Plex-Konto mit
   `external_user_id` `1`, und dessen `username` ist gleich dem
   `plexUsername` des Nutzers oder die `email` der Identität ist gleich
   der E-Mail des Nutzers. Verglichen wird ohne Rücksicht auf Groß- und
   Kleinschreibung.

Der Wert `1` als `external_user_id` zählt in den Regeln 2 und 3 nicht: So
führt Plex den Besitzer auf seinem eigenen Server, und bei zwei Servern
wäre er doppeldeutig. Dafür gibt es Regel 4.

An der Zielinstanz (Tracearr v3.3.3, zwei Plex-Server, 73 Identitäten,
abgefragt am 2026-12-17) ist `plex_account_id` bei allen Identitäten leer.
Getragen wird der Abgleich dort von Regel 2. Die beiden Besitzer sind nur
über Regel 3 oder 4 zu finden.

Passen mehrere Identitäten zu einem Seerr-Nutzer, gewinnt die mit der
früheren Regel, bei Gleichstand die erste in Tracearrs Reihenfolge.
Zusammengezählt wird nicht. Passen mehrere Seerr-Nutzer zu einer Identität,
gehören alle zu ihr.

Seerr-Nutzer ohne `plexId` oder ohne Treffer haben keine Tracearr-Daten.
Das ist kein Fehler.

### Wiedergabedaten am Titel

`GET /api/v1/media/:id/watch_data` behält Recht und Antwortform. Ist
Tracearr eingetragen, liefert die Route Tracearr-Daten und fragt Tautulli
nicht; sonst läuft der bisherige Tautulli-Code unverändert.

Aus Tracearr werden gefüllt:

- `playCount`, `playCount30Days`, `playCount7Days`: die zusammengezählten
  Wiedergaben (`combined.plays`) der Fenster `all_time`, `last_30`,
  `last_7`.
- `users`: die Seerr-Nutzer zu den Zuschauern. Zuschauer ohne Seerr-Konto
  entfallen.
- neu `tracearrUrl`, auf oberster Ebene der Antwort neben `data`:
  `<externalUrl>/media/<media_id>` mit der `media_id` aus Tracearrs
  Antwort.

`data4k` bleibt bei Tracearr leer, weil Tracearr pro Titel zählt und nicht
pro Fassung. Kennt Tracearr den Titel nicht, ist die Antwort leer (`{}`)
und die Oberfläche zeigt wie heute nichts.

In der Seitenleiste erscheint der Datenblock wie bisher. Ist `tracearrUrl`
gesetzt, steht dort zusätzlich „In Tracearr öffnen“. Der Link „In Tautulli
öffnen“ bleibt unangetastet: Er hängt wie heute nur davon ab, ob Tautulli
eingetragen ist, und führt weiterhin zu Tautulli.

### Wiedergabedaten im Nutzerprofil

`GET /api/v1/user/:id/watch_data` behält Recht und Antwortform. Mit
Tracearr:

- `playCount`: `all_time.plays` der zugeordneten Identität.
- `recentlyWatched`: aus dem Verlauf der Identität die zuletzt gesehenen
  Titel, jeder Titel einmal, neueste zuerst, höchstens 20. Gelesen wird
  eine Seite mit den 100 jüngsten Wiedergaben; ergeben die weniger als 20
  Titel, bleibt es bei weniger. Episoden zählen für ihre Serie. Ein
  Episodeneintrag trägt die TMDB-Nummer der Episode, nicht der Serie; die
  Serie wird über `show_media_id` und `GET /media/{id}` aufgelöst und das
  Ergebnis 24 Stunden zwischengespeichert. Es erscheinen nur Titel, die
  Seerr als Medium kennt; gesucht wird über TMDB-Nummer und Medientyp.

Hat der Nutzer keine Identität, ist die Antwort `playCount: 0` und eine
leere Liste.

### Reihe „Beliebt bei uns“

Neuer Reihentyp `TRACEARR_POPULAR`, **am Ende** der Aufzählung
`DiscoverSliderType` angehängt, weil die Zahlenwerte in der Datenbank
stehen. Die Reihe ist eingebaut, eingeschaltet und steht in der
Standardreihenfolge hinter der Plex-Watchlist. Bestehende Installationen
bekommen sie beim Start über den vorhandenen Mechanismus für eingebaute
Reihen.

Neue Route `GET /api/v1/discover/tracearr/popular` für jeden angemeldeten
Nutzer, Antwort in der üblichen Form der Discover-Routen:

1. `top-media` je einmal für Filme und Serien, `days=30`, `sort=viewers`,
   `pageSize=20`.
2. Beide Listen zusammenführen, nach Zuschauerzahl und dann nach
   Wiedergaben absteigend sortieren, Einträge ohne TMDB-Nummer streichen,
   die ersten 20 behalten.
3. Zu jedem Eintrag die TMDB-Daten in der Sprache des Nutzers holen und
   Seerrs Medienstatus anhängen. Schlägt ein einzelner Titel fehl, fällt
   nur er weg.

Ist Tracearr nicht eingetragen, nicht erreichbar oder liefert nichts, ist
die Ergebnisliste leer und die Reihe wird nicht angezeigt, so wie die
Watchlist-Reihe ohne Einträge. Die Antwort enthält nur Titel, keine
Nutzernamen und keine Zahlen.

Für die Titel gelten dieselben Filter wie in der Reihe „Trending“
(etwa ausgeblendete Titel der Sperrliste). Was die Trending-Route für den
anfragenden Nutzer herausfiltert, filtert auch diese Route.

Titel der Reihe: „Popular on Our Servers“, deutsch „Beliebt bei uns“.

### Fehlerverhalten

Jeder Fehler aus Tracearr (Zeitlimit, 401, 5xx, unlesbare Antwort) wird
mit dem Label `Tracearr` protokolliert. Die beiden `watch_data`-Routen
antworten dann mit demselben Fehlerstatus wie heute bei Tautulli-Fehlern;
die Oberfläche blendet die betroffene Stelle in dem Fall schon heute aus.
Die Reihen-Route antwortet mit leerer Liste. Keine Seite darf deswegen
hängen oder als Ganzes mit Fehler enden.

### Begleitendes

- Texte in `en.json` und `de.json`, erzeugt mit `pnpm i18n:extract`.
- `seerr-api.yml`: die neuen Routen und das Feld `tracearrUrl`.
- Eine Seite in der Doku neben der Tautulli-Beschreibung: einrichten, was
  angezeigt wird, was nicht.

### Tests

- Anbindung: Kopfzeile, seitenweises Lesen der Nutzerliste, Zeitlimit,
  Zwischenspeicher, Sperre nach einem Ausfall.
- Nutzerzuordnung: je ein Fall pro Regel 1 bis 4, Vorrang der Regeln,
  `1` zählt in Regel 2 und 3 nicht.
- `watch_data` am Titel und im Profil: mit Tracearr, ohne Tracearr
  (Tautulli-Weg unverändert), unbekannter Titel, Nutzer ohne Identität,
  Tracearr nicht erreichbar.
- Reihe: Zusammenführen und Sortieren, Einträge ohne TMDB-Nummer, nicht
  eingetragen, nicht erreichbar.
- Einstellungen: Speichern mit und ohne erreichbares Tracearr, nur Admins,
  Schlüssel nicht in den öffentlichen Einstellungen.

Die Tests laufen gegen nachgestellte Antworten. Deren Form stammt aus
echten Antworten der Zielinstanz vom 2026-12-17; Namen, E-Mail-Adressen,
IDs und Titel werden für die Testdaten durch erfundene ersetzt. Echte
Daten der Instanz und der API-Schlüssel gehören nicht ins Repository.

An der Zielinstanz bestätigt: alle Aufrufe der Tabelle oben, 401 bei
fehlendem oder falschem Schlüssel, 404 bei unbekanntem Titel und bei
falschem Medientyp, dieselbe Serie über TMDB- und TVDB-Nummer, TMDB-Nummer
bei allen Einträgen von `top-media` und im Verlauf, Verlauf neueste zuerst.

## Dem Bauenden überlassen

- Aufbau der Dateien und Hilfsfunktionen, Namen, Art des Zwischenspeichers.
- Genaue Stelle der Reihe in der Reihenfolge bestehender Installationen.

## Abnahme

1. Ohne eingetragenes Tracearr verhalten sich alle bestehenden Stellen wie
   vorher; die Reihe „Beliebt bei uns“ ist nicht zu sehen.
2. Mit eingetragenem Tracearr zeigt die Seitenleiste eines Titels die
   Wiedergaben beider Server zusammen, die Zuschauer mit Seerr-Konto und
   den Link „In Tracearr öffnen“.
3. Das Profil eines Nutzers eines der beiden Server zeigt dessen
   Wiedergabezahl und „Zuletzt gesehen“.
4. Die Startseite zeigt „Beliebt bei uns“ für jeden angemeldeten Nutzer.
5. Fällt Tracearr aus, laden alle Seiten weiter; die Tracearr-Stellen
   bleiben leer.
6. Falsche Adresse oder falscher Schlüssel werden beim Speichern
   abgelehnt.

Die Punkte 2 bis 4 werden am Ende zusätzlich gegen die Zielinstanz
geprüft, lesend und mit dem Schlüssel aus der Umgebung, nicht aus dem
Repository.
