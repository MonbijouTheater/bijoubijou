# bijoubijou – Schichtplanung Märchenhütten

Kleine Web-App für das Personal der Märchenhütten im Monbijoupark: Spielplan, Schichtplan, Einteilen und Tauschen, Ein- und Auschecken, Stunden mit Monatsabschluss, Chat, Checklisten und Schichtberichte.

Sie läuft auf einem Mac (oder jedem Rechner mit Node 22.5 oder neuer). Einen Datenbank-Server oder npm-Pakete braucht sie nicht. Alle Daten liegen in einer einzigen Datei: `data/huettenplan.sqlite`.

> **Betrieb, Update, Backup, Monatsabschluss und Hilfe bei Fehlern:** siehe [docs/betrieb.md](docs/betrieb.md).

## Auf einen Blick

| Was | Wo |
|---|---|
| **Echtbetrieb (das Team nutzt diese App)** | Server-Mac von Sebastian, im Dauerbetrieb, von außen über Tailscale mit https (Port 8443). Nur dort liegen die echten Daten. |
| **Kopien zum Ausprobieren** | Jeder andere Mac mit diesem Ordner, z. B. `localhost:3080`. Eigene Datenbank, hat mit dem Echtbetrieb nichts zu tun. |
| **Code** | GitHub, Repo `MonbijouTheater/bijoubijou`, Branch `main`. |
| **Spielplan-Quelle** | Google-Tabelle „Spielplan neu“ → privates Repo `MonbijouTheater/monbijou-intern` (`spielplan.json`, stündlich). |
| **Schichtplan-Quelle** | Google-Tabelle „Schichtplan“ → privates Repo `MonbijouTheater/schichtplan-bijoubijou-feed` (`schichtplan.xlsx`, stündlich gegen xx:37). |
| **Daten** | `data/huettenplan.sqlite` auf dem Server-Mac, Backups in `data/backups/`. Nie in Git. |

Eine Änderung am Code kommt so in den Echtbetrieb: Änderung speichern → nach `main` mergen → auf dem Server-Mac **Einstellungen → Update** klicken (siehe [Entwicklung](#entwicklung)).

## Schnellstart

**Am Mac (empfohlen):** Doppelklick auf `bijoubijou starten.command`. Das Fenster
- prüft Node.js und holt die neueste Version von GitHub,
- startet die App auf http://localhost:3080 und öffnet den Browser,
- zeigt die Adresse für Handys und andere Macs im selben WLAN (z. B. `http://Name.local:3080`).

Das Fenster muss offen bleiben. Solange es offen ist, schläft der Mac nicht ein.

**Im Terminal:**

```bash
node server.js            # läuft auf http://localhost:3080
PORT=8080 node server.js  # anderer Port
```

**Erster Login:** PIN **1234** (Admin „Sebastian (Produktion)“). Die PIN danach sofort unter **Mein Plan → Neue PIN** ändern. Solange sie 1234 ist, zeigt die App einen roten Hinweis.

Beim allerersten Start legt die App an: die vier Gewerke (Kasse 15 €, Einlass 15 €, Bühnenassistenz 16 €, Abenddienstleitung 18 €), Checklisten, den Spielplan aus `data/spielplan-seed.json` und daraus die Schichten.

## Was die App kann (Registerkarten)

**Aufbau (Design „Mac-Fenster“, Entwurf A aus `docs/design/`):** Am Computer stehen die Bereiche links in einer Seitenleiste (Planung · Ich · Team · Verwaltung). Ein Klick auf eine Schicht öffnet rechts die Details. Auf breiten Bildschirmen bleibt diese Spalte offen, ohne den Plan zu verdecken. Am Handy gibt es unten eine Tab-Leiste mit Mein Plan, Offen, Plan, Chat und „Mehr“ für den Rest. Der Plan zeigt die Tage als Zeilen und Tag-/Abendschicht als Spalten, je Gewerk eine Zeile mit Namen. Der Filter „Alle / Nur offen / Meine“ blendet Tage aus.

| Registerkarte | Wer | Wofür |
|---|---|---|
| **Plan** | alle (Einteilen nur Admin) | Alle Schichten mit Besetzung. Klick auf eine Schicht öffnet Details mit Checkliste und Schichtbericht. Admin teilt ein, ändert Zeiten/Besetzung, lässt den Dienstplan vorschlagen. |
| **Mein Plan** | alle | Eigene Schichten, „Heute“ mit **Ich bin da** / **Feierabend**, Nicht-Verfügbarkeit eintragen, Tausch anbieten, Kontaktdaten und PIN ändern. |
| **Offen** | alle | Freie Plätze und Tauschangebote der eigenen Gewerke übernehmen. |
| **Chat** | alle | Nachrichten ans Team. Tausch-Angebote erscheinen hier automatisch. |
| **Aufgaben** | alle | To-dos je Gewerk oder zu einzelnen Schichten. Wer abhakt, wird gespeichert. |
| **Stunden** | alle (eigene) / Admin (alle) | Stunden und Beträge je Monat, Warnungen, Hinweise zum Check-in, Monat freigeben & sperren, CSV für die Lohnabrechnung. |
| **Leute** | alle (Kontakte) / Admin (Stammdaten) | Telefon, WhatsApp, E-Mail. Admin: Gewerke, Beschäftigungsform, Budget, PIN, Verfügbarkeit. |
| **Spielplan** | alle (Ändern nur Admin) | Vorstellungen ansehen. Admin: aus „Spielplan neu“ aktualisieren oder per CSV ergänzen. |
| **Einstellungen** | Admin | Gewerke und Zeitregeln, Saison, Check-in-Start, Checklisten, Team/Excel einlesen, Update, Backup. |
| **Protokoll** | Admin | Wer hat wann was geändert, dazu alle Schichtberichte. |

Oben rechts schaltet **DE | EN** die Sprache um. Die Übersetzungen stehen in `public/i18n.js`. Neue Texte erscheinen auf Englisch so lange deutsch, bis sie dort ergänzt sind. Namen, Titel und Chat-Nachrichten werden nie übersetzt.

## Ablauf in der Saison

1. **Einstellungen** prüfen: Gewerke, Stundensätze, Zeitregeln (siehe unten), Soll-Besetzung, Spitzentage, Tauschmodus, „Check-in ab“.
2. **Leute** anlegen oder einlesen (siehe „Team einlesen“). Jede Person bekommt eine PIN. Link und PIN per WhatsApp verschicken. Die App lässt sich auf den Handy-Homescreen legen.
3. Mitarbeitende tragen unter **Mein Plan** ein, wann sie nicht können, und tragen sich unter **Offen** in freie Plätze ein.
4. Der Admin teilt unter **Plan** ein (Klick auf die Schicht, Person wählen). Gelbe oder rote Wellenlinie am Namen: über 85 % bzw. über dem Monatsbudget oder der Minijob-Grenze.
5. **Tausch:** Wer nicht kann, klickt „Tausch anbieten“. Die Person **bleibt eingeteilt**, bis jemand Passendes die Schicht unter „Offen“ übernimmt (ADL ↔ ADL, BA ↔ BA, Kasse ↔ Einlass). Wer übernimmt, bekommt dieselben Zeiten. Überschneidungen am selben Tag werden abgelehnt. Solange niemand übernommen hat, lässt sich das Angebot zurückziehen.
6. **Am Spieltag:**
   - **Mein Plan → Heute:** „Ich bin da“ geht ab 30 min vor der Kommzeit. Früheres Kommen zählt ab der Planzeit. „Feierabend“ geht am Schichttag und nach Mitternacht bis 6 Uhr. Wer das Auschecken vergisst, bekommt das Planende. Es zählt immer die Uhrzeit des Servers.
   - Nach dem Einchecken kann nur noch ein Admin die Zeiten ändern.
   - In der Schicht (Klick unter **Plan**) die Checkliste abhaken. Die ADL schreibt dort den Schichtbericht (Besucher, Kasse, Vorkommnisse).
7. **Monatsende:** siehe [Monatsabschluss in docs/betrieb.md](docs/betrieb.md#monatsabschluss).

## So entstehen die Schichten (Zeitregeln)

Die App rechnet die Schichten jedes Tages aus dem Spielplan aus, nach dem Muster des Schichtplans Dezember 2026 (Regeln in `muster.js`, gilt für alle Tage außerhalb des festen Plans, also ab Januar):

| Schicht | Wann | Besetzung |
|---|---|---|
| **Früh** | Mo–Fr mit Schulvorstellung (vor 12 Uhr), nicht in den Ferien | nur ADL: eine je Hütte mit Schulvorstellung |
| **Tag** | Nachmittag, wenn der Spieltag lang ist (siehe „Teilen“) | ADL, Kasse, Einlass und BA je Hütte |
| **Abend** | Abend; an kurzen Tagen die einzige Schicht | ADL, Kasse, Einlass und BA je Hütte |

- **Früh-ADL:** Die ADL der Hütte mit dem spätesten Schulstück kommt 120 min vor dem ersten Stück (meist 07:30), die zweite 60 min vor dem ersten Stück ihrer Hütte (meist 08:30). Beide bleiben bis 120 min nach dem letzten Stück ihrer Hütte: Hat ihre Hütte nur ein Stück (09:30), geht sie um 11:30, bei zwei Stücken (09:30 und 11:00) um 13:00. Das gilt auch für die zweite ADL (bestätigt 21.12.2026).
- **ADL und Kasse** gelten für beide Hütten: Beginn = erstes Stück des Tages − Vorlauf, Ende = letztes Stück + „Ende nach letztem Stück“.
- **Einlass und BA** planen **je Hütte** (Wilhelm, Jakob): Beginn = erstes Stück dieser Hütte − Vorlauf, Ende = letztes Stück dieser Hütte + „Ende nach letztem Stück“. Spielen beide Hütten, gibt es je zwei Plätze. Wer eingeteilt wird, bekommt die Zeiten des ersten freien Platzes (z. B. Einlass Wilhelm 13:00–17:15, Einlass Jakob 14:30–20:45). Die Hütte kommt aus „Spielplan neu“; fehlt sie, gilt die übliche Uhrzeit (17:00/19:00/21:00 Jakob, 17:30/19:30/21:15 Wilhelm).

| Gewerk | Vorlauf | Ende nach letztem Stück | Teilen ab |
|---|---|---|---|
| Kasse (K) | 75 min | 30 min | 360 min |
| Einlass (E) | 60 min | 105 min | 450 min |
| Bühnenassistenz (BA) | 60 min | 105 min | 450 min |
| Abenddienstleitung (ADL) | 120 min | 105 min | 450 min |

Alle Werte stehen in **Einstellungen → Gewerke** und lassen sich dort ändern. Ist „Ende nach letztem Stück“ leer, gilt Spieldauer (Standard 60 min) + Nachlauf (Standard 90 min) aus den Regeln.

- **Teilen:** Ist ein Fenster (bei Einlass/BA: das Fenster einer Hütte) länger als sein „Teilen ab“, wird es in der Mitte (auf 15 min gerundet) in Tag- und Abendschicht geteilt. Kürzere Fenster kommen ganz in die Schicht, in der sie beginnen. Beispiel: Spielt Jakob 17:00–21:00, machen Einlass und BA Jakob je eine Person durchgehend (16:00–22:45). Übergabe der ADL ist die Mitte ihres Fensters. Unter „Arbeitstag teilen“ lässt sich das Teilen ganz ausschalten.
- **Schichtzeit** = Zeit der ADL (wie im Schichtplan). Einlass, BA und Kasse haben ihre eigenen Zeiten und können davor beginnen oder danach enden.
- **Gastspiele** (Theatersport, Knack den Fall, Stand-up, Shakespeare, Christmas Carol) bringen ihre eigene Bühnencrew mit: ADL, Kasse und Einlass planen sie ein, die **BA nicht**. Ein Gastspiel allein (z. B. Theatersport am Montag) braucht also 3 Personen. Erkannt wird ein Gastspiel an der Zielgruppe „Gastspiel“ oder am Titel.
- **Vermietungen** (Titel enthält „Vermietung“) besetzen wir nicht. Ein Tag nur mit Vermietung bekommt keine Schicht.
- **Wird eine Vorstellung nachträglich zum Gastspiel**, fällt der BA-Platz auch in Schichten weg, in denen schon andere eingeteilt sind. Wer dort schon als BA eingeteilt ist, bleibt eingeteilt und bekommt die Schichtzeit angerechnet.
- **Ferien** ohne Schulvorstellungen stehen unter „Keine Schulvorstellungen“ (z. B. `12-23..01-03`). Dann zählen Vormittagsstücke wie am Wochenende zur Tagschicht.
- **Von Hand geänderte Schichten** (Zeiten oder Besetzung) werden beim Neuberechnen nicht überschrieben. Die Zeit jedes Gewerks wird auf die Schicht zugeschnitten.
- **Fester Plan:** Schichten, die per „Schichtplan 1:1 übernehmen“ aus der Excel kamen (Nov./Dez. 2026), und vergangene Tage ändert die App nie automatisch.

**Stunden und Geld:**
- Stunden = Kommzeit bis Ende des Gewerks in der Schicht. Wenn vorhanden, zählen stattdessen Check-in/Feierabend oder von Hand eingetragene Ist-Zeiten.
- Betrag = Stunden × Stundensatz des Gewerks.
- Warnungen: Minijob-Grenze (603 € in 2026, 633 € ab 2027), Monatsbudget, mehr als 10 h an einem Tag. Sonn- und Feiertage werden markiert.
- Unter **Stunden** gelb markiert: Abweichung vom Plan über 15 min, „nicht ausgecheckt“, „ohne Check-in“ (erst ab dem Datum unter **Einstellungen → Check-in ab**, voreingestellt 14.12.2026).
- Werkstudent:innen: Budget pro Woche in den Stammdaten pflegen (20 h in der Vorlesungszeit).

**Warum es so gebaut ist (Entscheidungen):**
- **Der Schichtplan Dezember 2026 ist die Vorlage** für alle späteren Monate. Der November war die Anlaufphase und gilt nicht als Vorlage.
- **Angleichen statt löschen:** Seit 14.12.2026 wird eingecheckt. Ein Import oder eine Neuberechnung darf deshalb keine Einteilungen mit Check-in, Bericht oder Aufgaben löschen, sonst gehen Stunden verloren.
- **Hütte einer Vorstellung:** kommt aus der Zielgruppe („Jacobhütte · …“). Fehlt sie, entscheidet die Uhrzeit. Bei gleicher Uhrzeit spielen beide Hütten.
- **Wer nicht geteilt wird, bleibt in der Schicht, in der er anfängt.** Eine Verteilung nach der Mitte des Fensters ergab falsche Schichten und wurde verworfen.
- **Schichtzeit = ADL-Zeit.** Ein Gesamtfenster aller Gewerke (z. B. 12:00–20:45) war verwirrend.

## Spielplan aktuell halten

- **Spielplan → „Aus „Spielplan neu“ aktualisieren“** liest die Google-Tabelle „Spielplan neu“. Das private Repo `MonbijouTheater/monbijou-intern` wandelt sie stündlich in `spielplan.json` um. Zuerst kommt eine Vorschau (neue Termine, wegfallende Termine, geänderte Titel). Übernommen wird erst nach Bestätigung, und nur ab morgen. Von Hand oder per CSV eingetragene Vorstellungen bleiben. Darstellernamen werden nicht übernommen.
  Zugang: GitHub-Anmeldung des Macs (`gh auth login`) oder ein Fine-grained Token mit Lesezugriff auf „Contents“ des Repos, einzutragen über den Knopf „GitHub-Zugang“.
- **CSV einfügen:** Zeilen wie `2027-01-20;19:00;Rumpelstilzchen & Ayşenbrödel;Erwachsene`.
- Danach **Plan → Aus Spielplan aktualisieren**, falls Schichten fehlen.
- Wird über das Saisonende hinaus gespielt: Saisonende in den Einstellungen verlängern.

## Team einlesen und Dienstplan vorschlagen

Immer erst **„Prüfen“**, dann **„Übernehmen“**. Namen landen nur in der lokalen Datenbank (`data/`), nie in Git.

- **Einstellungen → „Team und Dienstplan einlesen“:** Personalliste als Text (z. B. `Max Muster 25h/w ADL`, `Tom Probe, Schichten sind fix`, `Lea Muster, kann noch 30h im Dezember. BA/Kasse`) und/oder die Excel-Datei (Blätter *Notizen* = Personal und Gewerke, *SPERRER* = gesperrte Tage, *Schichtplan* = Einteilung; „?“ und leere Namen = offener Platz).
  Regelzeilen werden erkannt, z. B. „Wenn Helena und Finn am gleichen Tag arbeiten, bitte so lassen.“ oder „ADL im November ist fix.“
- **Einstellungen → „Schichtplan aus der Google-Tabelle“:** Holt die Google-Tabelle „Schichtplan“ über das Repo `MonbijouTheater/schichtplan-bijoubijou-feed` (dort stündlich abgerufen, sofort mit „Schichtplan jetzt abrufen.command“) und übernimmt sie genau wie „Schichtplan 1:1 übernehmen“: **Die Tabelle gilt** (Entscheidung 21.12.2026). Wer in der App tauscht oder einteilt, muss das auch in der Tabelle eintragen, sonst macht der nächste Abgleich es rückgängig. Hat sich die Tabelle zwischen Prüfen und Übernehmen geändert, verlangt die App erneut „Prüfen“. Ergebnis und Fehler stehen im Protokoll (`schichtplan.google`, `schichtplan.google.fehler`).
- **Einstellungen → „Schichtplan 1:1 übernehmen“:** Liest das Blatt „Schichtplan“ oder das erste Blatt mit „Datum“ und „ADL“ in Zeile 1. Die Spalten werden am Kopf erkannt: ADL, Kasse, Einlass-W./BA-W. (Wilhelm), Einlass-J./BA-J. (Jakob), ADL/Früh und ADL/2. (Schulvormittag), rechts daneben jeweils „Team“ mit dem Namen. Jede Person bekommt genau die Zeiten ihres Platzes. Muster der Tabelle:
  - Die Früh-Spalten eines Tages werden eine eigene Frühschicht, auch wenn sie in derselben Zeile wie der Nachmittag stehen.
  - Jede Zeile mit ADL ist eine Schicht. Eine Zeile ohne ADL gehört zur Schicht desselben Tages, mit der sie sich am meisten überschneidet.
  - „?“ oder leer = offener Platz. „Technik“ und „Schulung“ belegen den Platz, sind aber keine Person.
  - „A/B“ = beide Personen. Steht eine der beiden zur selben Zeit schon auf einem anderen Platz, bleibt nur die andere (z. B. „Doro/Romy“ → Romy).

  Im Zeitraum der Datei wird der Plan **angeglichen, nicht neu angelegt**: Einteilungen kommen dazu, ändern ihre Zeiten oder fallen weg. Check-ins, Ist-Zeiten, Schichtberichte, Checklisten und Aufgaben bleiben erhalten. Wer schon eingecheckt hat, bleibt eingeteilt, auch wenn er nicht mehr in der Tabelle steht. Abgerechnete (gesperrte) Monate werden übersprungen. Danach erzeugt die App in diesem Zeitraum keine Schichten mehr automatisch. Die Vorschau zeigt alle Änderungen und meldet offene Plätze, Vorstellungen ohne ADL, Tage ohne Schicht, Doppelbelegungen, mehr als 10 h am Tag und zu kurze Ruhezeiten.
- **Einstellungen → „Mitarbeiterliste“:** Blatt „Mitarbeiterliste“ (Name, Voller Name, Aufgabenbereiche, Stunden/Vertrag, E-Mail, Handy) und „Sperrtage einzeln“.
  Stunden: `20h` = pro Woche (Monat = × 4,45), `20h+` = 15 % mehr, `max. 60h` = pro Monat, `offen` = Budget bleibt. „Midijob“ setzt die Beschäftigungsform. „nur Dezember“, „ab 13.11.“ usw. setzen den Verfügbarkeitszeitraum.
- **Plan → „Dienstplan vorschlagen“:** verteilt nur **offene** Plätze im gewählten Zeitraum und zeigt vorher die Stunden je Person und Woche. Beachtet: Gewerke (Hauptgewerke zuerst), Sperrtage, Verfügbarkeit, Wochen- und Monatsbudget, Schichtlänge (höchstens 8 h, einstellbar), 11 h Ruhezeit, einen freien Tag pro Woche, „24.12./31.12. nur einer“. Leute mit „Schichten fix“ und die Leitung teilt er nie ein. Bestehende Einteilungen ändert er nie. Erst „Übernehmen“ schreibt in den Plan.
- **Besetzung je Schicht (Standard):** Kasse 1, ADL 1, Einlass 1 und BA 1 **je spielender Hütte**. Frühschicht: eine ADL je Hütte mit Schulvorstellung.

## Entwicklung

**Ablauf einer Änderung:**
1. Vor dem Arbeiten den neuesten Stand holen: `git fetch origin main && git merge origin/main` (in Claude Code macht das ein Start-Hook in `.claude/sync-main.sh` automatisch).
2. Ändern und `node --test` laufen lassen.
3. Neue Funktionen oder geänderte Regeln kurz hier in der README nachtragen, Betriebsthemen in `docs/betrieb.md`.
4. Speichern: Dribbler legt einen PR auf GitHub an und mergt ihn nach `main`.
5. Auf dem Server-Mac **Einstellungen → Update** klicken. Erst dann sieht das Team die Änderung.

**Mehrere Chats gleichzeitig:** Jeder Chat ändert nur „seine“ Registerkarte (Funktion `viewPlan`, `viewMine`, … in `public/app.js`) und den passenden Teil in `server.js`. Die Liste steht in `CLAUDE.md`. Neue CSS-Regeln bekommen ein eigenes Präfix (z. B. `.sp-` für Spielplan).

**Ausprobieren ohne echte Daten:** Eine Kopie der Datenbank anlegen und auf einem freien Port starten, z. B.

```bash
mkdir -p /tmp/bb-test && sqlite3 data/huettenplan.sqlite "VACUUM INTO '/tmp/bb-test/huettenplan.sqlite'"
DATA_DIR=/tmp/bb-test PORT=3998 BACKUP_HOURS=0 node server.js
```

**Einstellungen beim Start (Umgebungsvariablen):**

| Variable | Bedeutung | Standard |
|---|---|---|
| `PORT` | Port der App | 3080 |
| `DATA_DIR` | Ordner mit der Datenbank | `data/` |
| `BACKUP_HOURS` / `BACKUP_KEEP_DAYS` / `BACKUP_DIR` | automatisches Backup: alle wie viele Stunden (0 = aus), wie lange aufheben, wohin | 4 / 30 / `data/backups/` |
| `GITHUB_TOKEN` | Schlüssel für „Spielplan neu“, falls keiner in der App gespeichert ist und `gh` fehlt | – |
| `BB_RESTART` | `1` im Dauerbetrieb: nach einem Update beendet sich der Server, launchd startet ihn neu | – |
| `BB_TEST` | nur für Tests: Server-Uhr lässt sich verstellen | – |

Die Werte können auch in einer Datei `.env` im Projektordner stehen (Vorlage: `.env.example`). Werte, die schon beim Start gesetzt sind (z. B. in `de.bijoubijou.plist`), gehen vor. `.env` wird nie hochgeladen. Einen GitHub-Schlüssel deshalb nur dort oder in der App eintragen, nie in eine Datei im Repo.

**Schichtregeln ändern:** Die Regeln stehen in `muster.js` (Früh/Tag/Abend, Einlass und BA je Hütte) und `computeDayPlan` in `server.js`. Muss die echte Datenbank dabei einmalig umgestellt werden (z. B. neue Standardwerte bei den Gewerken), kommt in `server.js` ein neuer Block nach dem Muster `zeitlogik_v6` dazu (nächster: `zeitlogik_v7`). Er läuft genau einmal beim Start nach dem Update, setzt `needs_generate` und baut nur automatisch angelegte Schichten **ohne** Einteilung neu auf. Fester Plan, von Hand geänderte Schichten und Vergangenes bleiben.

## Tests

```bash
node --test               # ca. 1 Sekunde, 27 Tests
```

Die Tests starten einen eigenen Server mit leerer Test-Datenbank in einem Temp-Ordner. Die echte Datenbank in `data/` bleibt unberührt. Geprüft werden über die Schnittstelle: Stundenberechnung, Ein-/Auschecken, Monatssperre, Warnungen, CSV, Rechte (Mitarbeitende vs. Admin), Datenschutz und Login-Sperre. `test/muster.test.js` prüft die Schichtregeln ab Januar (Früh-ADL, Teilung, Einlass und BA je Hütte, Gastspiele, Vermietung).

Die Server-Uhr lässt sich nur im Testmodus (`BB_TEST=1`) über `POST /__test/clock` verstellen. Mit `BB_TEST_LOG=1 node test/api.test.js` erscheinen zusätzlich die Fehlermeldungen des Servers.

## Dateien

```
server.js                    Server + Schnittstelle (Node, SQLite eingebaut), Schichten aus dem Spielplan
muster.js                    Schichtmuster ab Januar (Früh/Tag/Abend, Einlass und BA je Hütte)
planer.js                    Dienstplan-Vorschlag
importer.js, xlsx.js         Einlesen von Personalliste und Excel, „Schichtplan 1:1 übernehmen“
public/                      Oberfläche (index.html, app.js, i18n.js = Englisch, style.css)
test/api.test.js             automatische Tests über die Schnittstelle
test/muster.test.js          Tests der Schichtregeln
data/spielplan-seed.json     Spielplan für den ersten Start
data/huettenplan.sqlite      alle Daten (wird beim Start angelegt, nie committen)
data/backups/                automatische Backups (nie committen)
docs/betrieb.md              Betriebs-Handbuch: Update, Backup, Monatsabschluss, Saisonwechsel, Fehlerhilfe
docs/design/                 Design-Entwürfe A–C (A „Mac-Fenster“ ist umgesetzt)
CLAUDE.md, .claude/          Hinweise und Start-Hook für Claude Code
bijoubijou starten.command   Start per Doppelklick (mit automatischem Update)
bijoubijou im Netzwerk oeffnen.command   App eines anderen Macs im WLAN öffnen
bijoubijou online teilen.command         vorübergehend per https-Link teilen
Version ausprobieren.command neue Version mit Datenkopie auf Port 3081 testen
de.bijoubijou.plist          Vorlage für den Dauerbetrieb (launchd)
```
