# bijoubijou – Betriebs-Handbuch

Kurze Anleitungen für den Alltag auf dem Haupt-Mac. Funktionen und Regeln der App stehen in der [README](../README.md).

## Wo läuft was

- **Echtbetrieb:** auf dem Server-Mac von Sebastian im Dauerbetrieb (siehe unten). Das Team erreicht ihn über Tailscale mit https auf Port 8443. Nur hier liegen die echten Daten, und nur hier zählen Update, Spielplan-Abruf und Import.
- **Andere Macs** (z. B. zum Entwickeln) haben eine eigene Datenbank. Was dort eingetragen wird, sieht das Team nicht.
- Im Zweifel: In der App unter **Einstellungen → Update** steht, welche Version läuft. Im **Protokoll** sieht man, ob es echte Check-ins von heute gibt.

### Zugänge (ohne Passwörter, nur wo sie liegen)

| Zugang | Wofür | Wo / wer |
|---|---|---|
| GitHub-Konto **MonbijouTheater** | Code (`bijoubijou`) und Spielplan-Quelle (`monbijou-intern`) | Produktion |
| GitHub-Zugang des Server-Macs | Update holen, „Spielplan neu“ und den Google-Schichtplan lesen (Lesezugriff auf `monbijou-intern` **und** `schichtplan-bijoubijou-feed`) | `gh auth login` auf dem Server-Mac oder Schlüssel unter **Spielplan → GitHub-Zugang**. Ablaufdatum des Schlüssels hier notieren: ____ |
| Tailscale | Zugriff von außen auf den Server-Mac | Konto, an dem der Server-Mac angemeldet ist |
| Admin-PIN der App | Einteilen, Stunden freigeben, Einstellungen | in der App unter **Leute**; jede Admin-Person kennt ihre eigene |

## Starten und beenden

- **Starten:** Doppelklick auf `bijoubijou starten.command`. Die App holt beim Start die neueste Version, läuft auf http://localhost:3080 und zeigt die Adresse fürs WLAN.
- **Beenden:** Fenster schließen oder `Ctrl+C`.
- Solange das Fenster offen ist, schläft der Mac nicht ein. Ist es zu, kann niemand die App erreichen.
- Fragt macOS, ob `node` eingehende Verbindungen annehmen darf: **Erlauben** klicken, sonst kommen die Handys nicht dran.

### Andere Geräte

- **Handys im selben WLAN:** die Adresse aus dem Startfenster im Browser öffnen (z. B. `http://Name.local:3080`).
- **Zweiter Mac:** `bijoubijou im Netzwerk oeffnen.command` doppelklicken und beim ersten Mal die Adresse eingeben. Die Daten bleiben auf dem Haupt-Mac.
- **Von unterwegs:** `bijoubijou online teilen.command` zeigt eine https-Adresse (`…trycloudflare.com`, schon in der Zwischenablage). Sie gilt nur, solange das Fenster offen ist. Beim nächsten Mal gibt es eine neue Adresse.
  Wichtig: Hat dieses Fenster bijoubijou selbst gestartet, läuft die App nach dem Schließen weiter. Bei Bedarf über die Aktivitätsanzeige den Prozess `node` beenden.

### Dauerbetrieb (Server-Mac)

Auf dem Server-Mac läuft bijoubijou ohne offenes Fenster, startet nach einem Absturz oder Neustart des Macs von selbst und hält den Mac wach (solange er am Strom hängt und der Deckel offen ist). Das Startfenster dann **nicht** zusätzlich öffnen (sonst `EADDRINUSE`).

Einrichten (einmalig):

```bash
cp de.bijoubijou.plist ~/Library/LaunchAgents/
# In der Datei /Users/DEINNAME/bijoubijou durch den echten Ordner ersetzen
# (und /opt/homebrew/bin/node durch die Ausgabe von `which node`), dann:
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/de.bijoubijou.plist
```

- **Neu starten:** `launchctl kickstart -k gui/$(id -u)/de.bijoubijou`
- **Abschalten:** `launchctl bootout gui/$(id -u)/de.bijoubijou`
- **Meldungen:** `data/server.log`
- Updates kommen im Dauerbetrieb nur über den Update-Knopf in den Einstellungen.

Die App hat keine eigene Verschlüsselung. Nie direkt ins Internet stellen, sondern nur über einen Tunnel mit https (Cloudflare Tunnel oder Tailscale).

## Update einspielen

**Weg 1 – Knopf in der App (empfohlen):** Einstellungen → Karte **Update** → „Aktualisieren und neu laden“. Die App holt die neue Version von GitHub, startet neu und lädt die Seite. Das dauert einige Sekunden. Im Protokoll steht danach ein Eintrag „update“.

**Weg 2 – Neustart:** Fenster schließen und `bijoubijou starten.command` erneut doppelklicken. Beim Start wird immer aktualisiert.

Nach dem Update kurz prüfen:
- Läuft die App, und klappt die Anmeldung?
- Stimmen die Einstellungen, z. B. „Check-in ab“?

**Neue Version vorher ausprobieren:** `Version ausprobieren.command` startet eine gewählte Version auf Port 3081 mit einer **Kopie** der Daten. Der Echtbetrieb auf 3080 bleibt unberührt. Was dort geändert wird, geht beim Schließen verloren.

## Backup

Alle Daten stecken in `data/huettenplan.sqlite`.

- **Automatisch:** Der Server legt alle 4 Stunden eine vollständige Kopie in `data/backups/` ab (z. B. `bijoubijou-2026-12-16_09-37.sqlite`). Kopien, die älter als 30 Tage sind, löscht er. Läuft der Server nicht oder schläft der Mac, holt er das Backup gleich nach dem Aufwachen nach. Einstellbar über `BACKUP_HOURS` (0 = aus), `BACKUP_KEEP_DAYS` und `BACKUP_DIR` (z. B. ein Cloud-Ordner, damit die Kopien auch einen Defekt des Macs überstehen).
- **Herunterladen:** Einstellungen → Karte **Daten** → „Backup herunterladen (SQLite)“. Die Datei heißt `bijoubijou-backup.sqlite`.
- **Wie oft:** mindestens einmal pro Woche und immer vor dem Monatsabschluss, vor dem Einlesen von Excel-Dateien und vor „Spielplan neu“.
- Das Backup am besten mit Datum umbenennen (z. B. `bijoubijou-2026-12-14.sqlite`) und außerhalb des Macs ablegen (USB-Stick, Cloud-Ordner).
- Die Datei enthält Namen, Telefonnummern, PINs und Stunden. Also nicht per E-Mail oder WhatsApp verschicken und nie in Git hochladen.

### Backup zurückspielen

1. App beenden (Startfenster schließen, im Dauerbetrieb `launchctl bootout gui/$(id -u)/de.bijoubijou`). Sie darf beim Austausch **nicht** laufen. Danach statt Doppelklick wieder `launchctl bootstrap …` wie oben.
2. Im Ordner `data/` die drei Dateien `huettenplan.sqlite`, `huettenplan.sqlite-wal` und `huettenplan.sqlite-shm` in einen Ordner `data/alt-JJJJ-MM-TT/` verschieben (nicht löschen).
3. Die Backup-Datei nach `data/` kopieren und in `huettenplan.sqlite` umbenennen.
4. `bijoubijou starten.command` doppelklicken und prüfen, ob Plan und Stunden stimmen.

Alles, was nach dem Backup eingetragen wurde (Check-ins, Tausch, Chat), ist danach weg. Das Team kurz informieren.

## Monatsabschluss

1. **Backup** herunterladen.
2. **Stunden** öffnen und den Monat wählen. Gelb markierte Zeilen durchgehen:
   - **Abweichung über 15 min:** Ist das plausibel? Sonst Zeiten korrigieren.
   - **nicht ausgecheckt:** Es zählt das Planende. Bei Bedarf das richtige Ende eintragen.
   - **ohne Check-in:** Hat die Person wirklich gearbeitet? Gilt erst ab „Check-in ab“ (14.12.2026).
   - Warnungen zu Minijob-Grenze, Monatsbudget oder mehr als 10 h am Tag prüfen.
3. **„Monat freigeben & sperren“** klicken (nur Admin). Danach ändert niemand mehr etwas an diesem Monat: keine Zeiten, kein Ein-/Auschecken, kein Einteilen, Tauschen oder Löschen, keine Schicht-Änderungen. Planer und Excel-Import lassen den Monat aus. Kommzeit, Ende und Stundensatz jeder Einteilung werden festgeschrieben. Spätere Änderungen an Spielplan oder Stundensätzen ändern den Monat also nicht mehr.
4. **CSV** herunterladen und an die Lohnabrechnung geben. Die Spalten „Erfassung“ und „Hinweis“ zeigen, ob die Zeit per Check-in, von Hand oder nach Plan erfasst wurde.
5. Muss doch noch etwas korrigiert werden: Freigabe unter **Stunden** aufheben, korrigieren, wieder freigeben, neue CSV ziehen.

## Neuer Monat, Jahreswechsel, neue Saison

Kurze Checkliste, damit der nächste Monat sauber geplant ist:

1. **Vormonat abschließen** (siehe oben) und **Backup** herunterladen.
2. **Update** einspielen, damit die neuesten Schichtregeln laufen.
3. **Spielplan → aus „Spielplan neu“ aktualisieren**. Vorschau prüfen: stimmen Titel, Uhrzeiten und Hütten?
4. **Einstellungen prüfen:**
   - **Saison von … bis:** reicht sie bis zum letzten Spieltag? Sonst verlängern, sonst fehlen Schichten.
   - **Keine Schulvorstellungen:** Schulferien eintragen (z. B. Berliner Winter- und Osterferien), sonst plant die App Frühschichten.
   - Stundensätze und Zeitregeln der Gewerke.
5. **Plan** durchsehen: Gibt es zu jedem Spieltag Schichten? Falls nicht: **Plan → Aus Spielplan aktualisieren**. Schichten an Tagen ohne Vorstellung löschen.
6. **Leute:** Verfügbarkeit, Budgets und neue oder ausgeschiedene Personen pflegen. Die Minijob-Grenze kennt die App nur für 2026 (603 €) und 2027 (633 €). **Vor Januar 2028** muss der neue Wert im Code ergänzt werden (`server.js`, Regel `minijob_2027`), sonst rechnet die App ab 2028 wieder mit 603 €.
7. Einteilen von Hand oder mit **Plan → Dienstplan vorschlagen** (erst Prüfen, dann Übernehmen).
8. Kommt der Plan stattdessen als Excel: **Einstellungen → Schichtplan 1:1 übernehmen**, erst Prüfen, dann Übernehmen. Die Vorschau meldet Doppelbelegungen, offene Plätze und zu kurze Ruhezeiten.
9. Ablaufdatum des GitHub-Schlüssels prüfen (siehe Zugänge).

## Hilfe bei Fehlern

| Problem | Lösung |
|---|---|
| „Node.js ist nicht installiert“ / „zu alt“ | Von https://nodejs.org die LTS-Version installieren (mindestens 22.5), dann erneut doppelklicken. |
| Startfenster meldet `EADDRINUSE` | Die App läuft schon, oft in einem anderen Fenster. Dieses Fenster nutzen oder den alten `node`-Prozess in der Aktivitätsanzeige beenden. |
| Handys erreichen die App nicht | Gleiches WLAN? Startfenster offen? macOS-Frage zu `node` mit „Erlauben“ beantwortet? Notfalls die Adresse mit Zahlen (`http://192.168…:3080`) aus dem Startfenster versuchen. |
| „Update nicht abrufbar“ | Kein Internet oder keine GitHub-Anmeldung. Die vorhandene Version startet trotzdem. Später erneut versuchen. |
| Spielplan: „GitHub lehnt den Schlüssel ab“ / „keinen Zugriff auf monbijou-intern“ | Der Abruf läuft auf dem **Server-Mac**, nicht auf deinem Gerät. Dort fehlt ein gültiger Zugang. Auf GitHub (Konto MonbijouTheater) unter Settings → Developer settings → Fine-grained tokens einen Schlüssel anlegen: Repository nur `monbijou-intern`, Recht „Contents: Read-only“. Dann in der App **Spielplan → GitHub-Zugang** einfügen. Den Ablauftermin notieren und rechtzeitig erneuern. |
| Google-Schichtplan: „schichtplan.xlsx nicht gefunden“ | Entweder fehlt dem GitHub-Schlüssel des Server-Macs das Repo `schichtplan-bijoubijou-feed` (auf GitHub beim Schlüssel unter „Repository access“ ergänzen, Recht „Contents: Read-only“), oder der Abruf von Google klappt nicht. Dann steht der Grund im Repo in `protokoll.md` (meist: Tabelle nicht für „Jeder mit dem Link“ freigegeben). |
| Google-Schichtplan: Änderung fehlt noch | Der Abruf läuft stündlich gegen xx:37. Sofort: `Schichtplan jetzt abrufen.command` im Projekt schichtplan-bijoubijou-feed doppelklicken oder auf GitHub unter Actions → „Schichtplan abrufen“ → Run workflow. |
| „Update nicht möglich: lokale Änderungen“ | Im Ordner wurde eine Datei von Hand geändert. Nicht selbst löschen, sondern Technik fragen. |
| „Kein Git-Ordner“ / „nicht auf main“ | Diese Kopie kann sich nicht selbst aktualisieren (z. B. ZIP oder „Version ausprobieren“). Den Haupt-Ordner mit `bijoubijou starten.command` nutzen. |
| Anmeldung gesperrt | Nach 5 falschen PINs ist 15 min Pause. Abwarten. |
| PIN vergessen | Ein Admin öffnet **Leute → Bearbeiten**, sieht die PIN („zeigen“) oder vergibt eine neue. |
| Admin-PIN vergessen | Ein anderer Admin kann sie unter **Leute** zurücksetzen. Gibt es keinen: Technik fragen. |
| „Dieser Monat ist abgerechnet und gesperrt“ | Der Monat ist freigegeben. Nur ein Admin kann die Freigabe unter **Stunden** aufheben. |
| „Einchecken geht nur am Schichttag“ | Check-in ist erst ab 30 min vor der Kommzeit möglich, Feierabend nach Mitternacht nur bis 6 Uhr. Sonst trägt ein Admin die Zeit von Hand ein. |
| Seite bleibt nach Update leer | Seite neu laden. Hilft das nicht: Startfenster schließen und neu starten. |
| Etwas ist komisch, keiner weiß was | **Protokoll** zeigt, wer wann was geändert hat. Fehlermeldungen stehen im Startfenster (bzw. in `data/server.log` im Dauerbetrieb). |
