#!/usr/bin/env node
// bijoubijou – Schichtplanung Märchenhütten
// Node >= 22, keine Abhängigkeiten (node:sqlite eingebaut)
'use strict';
process.removeAllListeners('warning');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { execFileSync, spawn } = require('node:child_process');

const muster = require('./muster.js'); // Schichtmuster je Tag (Früh/Tag/Abend, Einlass und BA je Hütte)
// Optionale Einstellungen aus .env (Vorlage: .env.example, nie in Git). Schon gesetzte Umgebungsvariablen gehen vor; Tests lesen sie nicht.
if (!process.env.BB_TEST) { try { process.loadEnvFile(path.join(__dirname, '.env')); } catch (e) { if (e.code !== 'ENOENT') console.warn('.env nicht lesbar:', e.message); } }
const PORT = Number(process.env.PORT || 3080);
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'huettenplan.sqlite'));
db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');

// ---------- Schema ----------
db.exec(`
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS gewerke(id INTEGER PRIMARY KEY, name TEXT, short TEXT, rate REAL, lead_min INTEGER, lead_handover_min INTEGER,
  demand_day INTEGER DEFAULT 0, demand_eve INTEGER DEFAULT 1, demand_eve_peak INTEGER DEFAULT 1, color TEXT, sort INTEGER DEFAULT 0, active INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS people(id INTEGER PRIMARY KEY, name TEXT, phone TEXT, email TEXT, pin TEXT, token TEXT, role TEXT DEFAULT 'staff',
  employment TEXT DEFAULT 'minijob', budget_month REAL DEFAULT 40, budget_week REAL DEFAULT 20, gewerke TEXT DEFAULT '[]', notes TEXT, active INTEGER DEFAULT 1, created TEXT);
CREATE TABLE IF NOT EXISTS performances(id INTEGER PRIMARY KEY, date TEXT, time TEXT, title TEXT, audience TEXT, source TEXT DEFAULT 'import', UNIQUE(date,time,title));
CREATE TABLE IF NOT EXISTS shifts(id INTEGER PRIMARY KEY, date TEXT, kind TEXT, start TEXT, end TEXT, note TEXT, manual INTEGER DEFAULT 0, UNIQUE(date,kind));
CREATE TABLE IF NOT EXISTS demand(shift_id INTEGER, gewerk_id INTEGER, count INTEGER, PRIMARY KEY(shift_id,gewerk_id));
CREATE TABLE IF NOT EXISTS assignments(id INTEGER PRIMARY KEY, shift_id INTEGER, gewerk_id INTEGER, person_id INTEGER, status TEXT DEFAULT 'fest',
  arrive TEXT, actual_start TEXT, actual_end TEXT, note TEXT, created TEXT, released_by INTEGER);
CREATE TABLE IF NOT EXISTS availability(person_id INTEGER, date TEXT, status TEXT, note TEXT, PRIMARY KEY(person_id,date));
CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY, channel TEXT, person_id INTEGER, text TEXT, ts TEXT, pinned INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS checklist(id INTEGER PRIMARY KEY, gewerk_id INTEGER, text TEXT, phase TEXT DEFAULT 'start', sort INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS checks(shift_id INTEGER, item_id INTEGER, person_id INTEGER, ts TEXT, PRIMARY KEY(shift_id,item_id));
CREATE TABLE IF NOT EXISTS todos(id INTEGER PRIMARY KEY, gewerk_id INTEGER, shift_id INTEGER, text TEXT, done INTEGER DEFAULT 0, done_by INTEGER, done_ts TEXT, created_by INTEGER, ts TEXT);
CREATE TABLE IF NOT EXISTS reports(shift_id INTEGER PRIMARY KEY, person_id INTEGER, text TEXT, visitors INTEGER, cash REAL, incidents TEXT, ts TEXT);
CREATE TABLE IF NOT EXISTS log(id INTEGER PRIMARY KEY, ts TEXT, person_id INTEGER, action TEXT, detail TEXT);
`);

for (const sql of ['ALTER TABLE gewerke ADD COLUMN end_after_last INTEGER', "ALTER TABLE people ADD COLUMN fixed INTEGER DEFAULT 0", "ALTER TABLE people ADD COLUMN main_gewerke TEXT DEFAULT '[]'", "ALTER TABLE people ADD COLUMN aliases TEXT DEFAULT ''", "ALTER TABLE people ADD COLUMN available_from TEXT DEFAULT ''", "ALTER TABLE people ADD COLUMN available_until TEXT DEFAULT ''", 'ALTER TABLE assignments ADD COLUMN plan_end TEXT', 'ALTER TABLE gewerke ADD COLUMN split_min INTEGER', 'ALTER TABLE assignments ADD COLUMN checkin_ts TEXT', 'ALTER TABLE assignments ADD COLUMN checkout_ts TEXT', 'ALTER TABLE assignments ADD COLUMN lock_arrive TEXT', 'ALTER TABLE assignments ADD COLUMN lock_end TEXT', 'ALTER TABLE assignments ADD COLUMN lock_rate REAL']) {
  try { db.exec(sql); } catch (e) { /* Spalte existiert schon */ }
}
const q = (sql) => db.prepare(sql);
const all = (sql, ...p) => q(sql).all(...p);
const get = (sql, ...p) => q(sql).get(...p);
const planCache = new Map(); // Arbeitstage je Datum; wird bei Änderungen an Spielplan, Gewerken und Regeln geleert
const run = (sql, ...p) => { if (/performances|gewerke|settings/i.test(sql)) planCache.clear(); return q(sql).run(...p); };
// Uhr: im Testmodus (BB_TEST=1) per POST /__test/clock verstellbar, sonst immer die echte Zeit
let testClock = null;
const clock = () => (process.env.BB_TEST && testClock ? new Date(testClock) : new Date());
const now = () => clock().toISOString();
const setting = (k, d) => { const r = get('SELECT value FROM settings WHERE key=?', k); return r ? JSON.parse(r.value) : d; };
const setSetting = (k, v) => run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', k, JSON.stringify(v));
const clients = new Set();
function broadcast(msg) { const s = `data: ${JSON.stringify(msg)}\n\n`; for (const c of clients) c.write(s); }
const log = (pid, action, detail) => { run('INSERT INTO log(ts,person_id,action,detail) VALUES(?,?,?,?)', now(), pid || null, action, detail || ''); broadcast({ type: 'log' }); };

// ---------- Seed ----------
if (!get('SELECT 1 FROM settings WHERE key=?', 'seeded')) {
  setSetting('season', { start: '2026-11-13', end: '2027-01-31', name: 'Märchenhütten Winter 2026/27' });
  setSetting('rules', { day_cutoff: '13:00', play_min: 60, after_min: 90, after_min_floor: 90, split_min: 360, max_shift_min: 360, split_mode: 'half', pause_min: 180, minijob_2026: 603, minijob_2027: 633, max_day_h: 10, rest_h: 11, peak_days: [5, 6, 0], peak_from: '2026-12-01', peak_to: '2026-12-31', swap_mode: 'direct' });
  setSetting('admin_pin', '1234');
  const gw = [
    ['Kasse', 'K', 15, 75, 0, 1, 1, 1, '#2f6fde'],
    ['Einlass', 'E', 15, 60, 0, 1, 1, 1, '#1f9d55'],
    ['Bühnenassistenz', 'BA', 16, 60, 0, 2, 2, 2, '#b7791f'],
    ['Abenddienstleitung', 'ADL', 18, 90, 0, 1, 1, 1, '#c53030'],
  ];
  gw.forEach((g, i) => run('INSERT INTO gewerke(name,short,rate,lead_min,lead_handover_min,demand_day,demand_eve,demand_eve_peak,color,sort) VALUES(?,?,?,?,?,?,?,?,?,?)', ...g, i));
  const cl = {
    1: [['Kasse aufschließen, Wechselgeld zählen', 'start'], ['Kassensystem/Billeto-Scanner starten', 'start'], ['Kassenabschluss, Bericht ausdrucken', 'ende'], ['Einnahmen übergeben an ADL', 'ende']],
    2: [['Hütten heizen (alle Öfen an)', 'start'], ['Wege und Eingänge prüfen, Licht an', 'start'], ['Einlasslisten/Scanner bereit', 'start'], ['Öfen aus, Hütten kontrollieren', 'ende']],
    3: [['Bühne und Requisiten vorbereiten', 'start'], ['Absprache mit Darsteller:innen', 'start'], ['Bühne aufräumen, Requisiten verstauen', 'ende']],
    4: [['Aufschließen, Rundgang, Strom/Heizung', 'start'], ['Anwesenheit aller Gewerke und Darsteller:innen prüfen', 'start'], ['Notausgänge und Feuerlöscher prüfen', 'start'], ['Kassenabrechnung entgegennehmen', 'ende'], ['Abschließen, Rundgang, Schichtbericht ausfüllen', 'ende']],
  };
  Object.entries(cl).forEach(([g, items]) => items.forEach(([t, ph], i) => run('INSERT INTO checklist(gewerk_id,text,phase,sort) VALUES(?,?,?,?)', g, t, ph, i)));
  const seedFile = path.join(DATA_DIR, 'spielplan-seed.json');
  if (fs.existsSync(seedFile)) {
    const rows = JSON.parse(fs.readFileSync(seedFile, 'utf8'));
    const ins = q('INSERT OR IGNORE INTO performances(date,time,title,audience,source) VALUES(?,?,?,?,?)');
    rows.forEach(r => ins.run(r.date, r.time, r.title, r.audience, 'import'));
  }
  run('INSERT INTO people(name,role,pin,token,employment,gewerke,created,budget_month,budget_week) VALUES(?,?,?,?,?,?,?,?,?)', 'Sebastian (Produktion)', 'admin', '1234', crypto.randomBytes(12).toString('hex'), 'leitung', '[4]', now(), 999, 99);
  setSetting('seeded', true);
  setSetting('needs_generate', true);
}

// Reparatur: Personen ohne PIN (früherer Fehler beim Speichern unter „Mein Plan“) bekommen wieder eine
for (const p of all("SELECT id,name,role FROM people WHERE pin IS NULL OR TRIM(pin)=''")) {
  let pin = p.role === 'admin' ? '1234' : '';
  while (!pin || get('SELECT 1 FROM people WHERE pin=?', pin)) pin = String(Math.floor(1000 + Math.random() * 9000));
  run('UPDATE people SET pin=? WHERE id=?', pin, p.id);
  console.log(`PIN-Reparatur: ${p.name} hat jetzt die PIN ${pin}`);
}

// ---------- Zeitlogik ----------
const toMin = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
// Ein-/Auschecken: Datum und Uhrzeit in Berlin, gesperrte (abgerechnete) Monate
const berlinNow = () => { const d = clock(); return { date: d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' }), hm: d.toLocaleTimeString('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit', hour12: false }) }; };
const monthLocked = (date) => setting('hours_locked', []).includes(String(date).slice(0, 7));
const LOCKED_MSG = 'Dieser Monat ist abgerechnet und gesperrt. Die Produktion kann die Freigabe unter „Stunden“ aufheben.';
const minDiff = (x, y) => ((toMin(x) - toMin(y) + 720 + 1440) % 1440) - 720; // x minus y in Minuten, über Mitternacht
const toT = (m) => { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
const addDays = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const dow = (d) => new Date(d + 'T12:00:00Z').getUTCDay();
const isPeak = (date) => { const r = setting('rules'); return date >= r.peak_from && date <= r.peak_to && r.peak_days.includes(dow(date)); };
const isHoliday = (d) => ['2026-12-25', '2026-12-26', '2027-01-01'].includes(d) || dow(d) === 0;

// Arbeitstag eines Tages aus dem Spielplan nach dem Muster des Schichtplans Dez. 2026 (Regeln in muster.js):
// Schulvormittag = Frühschicht nur mit ADL (eine je Hütte), Nachmittag/Abend = ADL und Kasse für beide Hütten, Einlass und BA je Hütte
// mit den Zeiten ihrer Hütte; lange Fenster werden in Tag- und Abendschicht geteilt.
// day.parts: je Schicht { kind, s, e, win: { gewerk_id: [Beginn, Ende] }, slots: { gewerk_id: [[Beginn, Ende, Hütte], …] }, school }
// (Minuten, Ende kann über 1440 liegen).
function dayPlan(date) {
  if (planCache.has(date)) return planCache.get(date);
  const day = computeDayPlan(date); planCache.set(date, day); return day;
}
function isSchoolDay(date, rules) {
  if (dow(date) === 0 || dow(date) === 6 || isHoliday(date)) return false;
  const md = date.slice(5);
  return !(rules.no_school || []).some(r => { const [a, b] = String(r).split('..').map(x => x.trim()); if (!a || !b) return false; return a <= b ? md >= a && md <= b : md >= a || md <= b; });
}
function computeDayPlan(date) {
  const rules = setting('rules');
  const perfs = all('SELECT time,title,audience FROM performances WHERE date=? ORDER BY time', date);
  if (!perfs.length) return null;
  const ps = perfs.map(p => toMin(p.time));
  const parts = muster.dayParts(perfs, all('SELECT * FROM gewerke WHERE active=1'), rules, isSchoolDay(date, rules));
  if (!parts.length) return null;
  const kinds = parts.length === 1 ? [parts[0].s < toMin(rules.day_cutoff) ? 'tag' : 'abend'] : parts.length === 2 ? ['tag', 'abend'] : ['tag', 'mitte', 'abend'];
  parts.forEach((p, i) => { p.kind = kinds[i]; });
  const start = Math.min(...parts.map(p => p.s)), end = Math.max(...parts.map(p => p.e));
  return { first: ps[0], last: ps[ps.length - 1], start, end, total: end - start, parts, split: parts.filter(p => !p.school).length > 1, mode: rules.split_mode };
}
// Arbeitsfenster eines Gewerks in einer Schicht (absolute Minuten). Bei von Hand geänderten Schichten auf die Schicht
// zugeschnitten. Gewerk ohne Fenster in dieser Schicht → leeres Fenster (Besetzung 0).
function shiftWin(shift) { const s = toMin(shift.start); let e = toMin(shift.end); if (e <= s) e += 1440; return [s, e]; }
function gwWindow(shift, gw) {
  const [ss, se] = shiftWin(shift), dp = dayPlan(shift.date);
  if (!dp) return [ss - (gw.lead_min || 0), se]; // von Hand angelegte Schicht ohne Vorstellungen: Beginn der Schicht = erstes Stück
  const part = dp.parts.find(x => x.kind === shift.kind);
  if (!part) return [ss, se];
  const w = part.win[gw.id];
  if (!w) return [ss, ss];
  if (!shift.manual) return w; // automatisch angelegt: Fenster des Gewerks laut Muster (kann über die ADL-Zeit hinausgehen)
  const a = Math.max(ss, w[0]), e = Math.min(se, w[1]);
  return e > a ? [a, e] : [ss, ss];
}
// Besetzung: Frühschicht eine ADL je Hütte; sonst Besetzung aus den Einstellungen, bei Einlass/BA je spielender Hütte
function demandFor(date, part, g, a, e) {
  const sl = part.slots?.[g.id];
  if (e <= a || !sl) return 0;
  if (part.school) return sl.length;
  const base = part.kind === 'tag' ? g.demand_day : (isPeak(date) ? g.demand_eve_peak : g.demand_eve);
  return muster.PER_HUT.has(g.short.toUpperCase()) ? base * sl.length : base;
}
// Kommzeit/Ende für eine neue Einteilung: haben die Plätze eines Gewerks unterschiedliche Zeiten (z. B. Einlass Wilhelm und Jakob,
// zweite Früh-ADL), bekommt die neue Person die Zeiten des ersten noch freien Platzes. Sonst null (= Zeiten der Schicht).
function slotTimes(shift, gw) {
  if (shift.manual) return null;
  const part = dayPlan(shift.date)?.parts.find(x => x.kind === shift.kind), sl = part?.slots?.[gw.id];
  if (!sl || sl.length < 2 || sl.every(x => x[0] === sl[0][0] && x[1] === sl[0][1])) return null;
  const per = Math.max(1, Math.round((get('SELECT count FROM demand WHERE shift_id=? AND gewerk_id=?', shift.id, gw.id)?.count ?? sl.length) / sl.length));
  const taken = all("SELECT arrive FROM assignments WHERE shift_id=? AND gewerk_id=? AND status!='frei'", shift.id, gw.id).map(a => a.arrive);
  for (const x of sl) { const t = toT(x[0]); if (taken.filter(a => a === t).length < per) return [t, toT(x[1])]; }
  return null;
}

function regenerateShifts(pid) {
  const rules = setting('rules');
  const dates = all('SELECT DISTINCT date FROM performances ORDER BY date');
  const gws = all('SELECT * FROM gewerke WHERE active=1');
  let created = 0;
  const fixed = setting('fixed_plan'); // Zeitraum eines 1:1 übernommenen Schichtplans: dort nichts automatisch anlegen oder ändern
  for (const { date } of dates) {
    if (fixed && date >= fixed.from && date <= fixed.to) continue;
    if (monthLocked(date)) continue; // abgerechneter Monat: Schichten bleiben, wie sie sind
    const dp = dayPlan(date);
    const want = dp?.parts || []; // z. B. Tag nur mit Vermietung: keine Schicht
    for (const w of want) {
      const start = toT(w.s), end = toT(w.e);
      const ex = get('SELECT * FROM shifts WHERE date=? AND kind=?', date, w.kind);
      if (ex) {
        if (ex.manual) continue;
        run('UPDATE shifts SET start=?,end=? WHERE id=?', start, end, ex.id);
        // Besetzung neu nach den Regeln (z. B. Schulvormittag nur ADL). Ist schon jemand eingeteilt, bleibt die Besetzung, nur ein Gewerk,
        // das in der Schicht nicht mehr gebraucht wird (z. B. BA beim Gastspiel), behält bloß noch die Plätze der schon Eingeteilten.
        const hasAsg = get('SELECT 1 FROM assignments WHERE shift_id=?', ex.id);
        for (const g of gws) {
          const [a, e] = gwWindow({ date, kind: w.kind, start, end }, g), want = demandFor(date, w, g, a, e);
          if (hasAsg && want) continue;
          const count = hasAsg ? get("SELECT count(*) n FROM assignments WHERE shift_id=? AND gewerk_id=? AND status!='frei' AND person_id IS NOT NULL", ex.id, g.id).n : want;
          run('INSERT INTO demand(shift_id,gewerk_id,count) VALUES(?,?,?) ON CONFLICT(shift_id,gewerk_id) DO UPDATE SET count=excluded.count', ex.id, g.id, count);
        }
        continue;
      }
      const r = run('INSERT INTO shifts(date,kind,start,end) VALUES(?,?,?,?)', date, w.kind, start, end);
      const sid = Number(r.lastInsertRowid); created++;
      for (const g of gws) {
        const [a, e] = gwWindow({ date, kind: w.kind, start, end }, g);
        run('INSERT INTO demand(shift_id,gewerk_id,count) VALUES(?,?,?)', sid, g.id, demandFor(date, w, g, a, e));
      }
    }
    // nicht mehr benötigte, nicht von Hand angelegte Schicht ohne Einteilung entfernen (z. B. Tag zusammengefasst)
    for (const s of all('SELECT * FROM shifts WHERE date=? AND manual=0', date)) {
      if (want.some(w => w.kind === s.kind) || get('SELECT 1 FROM assignments WHERE shift_id=?', s.id)) continue;
      run('DELETE FROM demand WHERE shift_id=?', s.id); run('DELETE FROM shifts WHERE id=?', s.id);
    }
  }
  if (created) log(pid, 'shifts.generate', `${created} Schichten angelegt`);
  return created;
}

// Arbeitszeit einer eingeteilten Person: Fenster ihres Gewerks; wird das Gewerk in der Schicht nicht mehr gebraucht
// (z. B. BA, nachdem die Vorstellung zum Gastspiel wurde), gilt die Schichtzeit statt 0 Stunden
function asgWindow(shift, gw) { const w = gwWindow(shift, gw); return w[1] > w[0] ? w : shiftWin(shift); }
// Kommzeit/Ende je Gewerk (feste Vorlaufzeiten, Kassenende, Arbeitstagende), Ist-Zeiten gehen vor
function arrival(shift, gw, asg) {
  if (asg && asg.lock_arrive) return asg.lock_arrive; // beim Freigeben des Monats festgeschrieben
  if (asg && asg.arrive) return asg.arrive;
  return toT(asgWindow(shift, gw)[0]);
}
function endOf(shift, gw, asg) { return asg?.lock_end || asg?.plan_end || toT(asgWindow(shift, gw)[1]); } // plan_end: Ende laut übernommenem Schichtplan
// Monat freigeben: Kommzeit, Ende und Stundensatz jeder Einteilung festschreiben, damit spätere Änderungen
// (Spielplan, Vorlaufzeiten, Stundensätze, Schichtzeiten) die abgerechneten Stunden nicht mehr verändern
function freezeMonth(month, on) {
  if (!on) return run("UPDATE assignments SET lock_arrive=NULL,lock_end=NULL,lock_rate=NULL WHERE shift_id IN (SELECT id FROM shifts WHERE substr(date,1,7)=?)", month);
  for (const r of all("SELECT a.*,s.date,s.start,s.end,s.kind,g.rate,g.lead_min,g.end_after_last FROM assignments a JOIN shifts s ON s.id=a.shift_id JOIN gewerke g ON g.id=a.gewerk_id WHERE substr(s.date,1,7)=? AND a.status!='frei' AND a.lock_arrive IS NULL", month)) {
    const sh = { id: r.shift_id, date: r.date, start: r.start, end: r.end, kind: r.kind }, g = { id: r.gewerk_id, lead_min: r.lead_min, end_after_last: r.end_after_last };
    run('UPDATE assignments SET lock_arrive=?,lock_end=?,lock_rate=? WHERE id=?', arrival(sh, g, r), endOf(sh, g, r), r.rate, r.id);
  }
}
function hoursOf(shift, gw, asg) {
  const a = asg.actual_start || arrival(shift, gw, asg), e = asg.actual_end || endOf(shift, gw, asg);
  let m = toMin(e) - toMin(a); if (m < 0) m += 1440; return Math.round(m / 6) / 10;
}

// Schichttausch: angebotene Schicht (status 'tausch') bleibt bei der Person, bis jemand Gleichqualifiziertes sie übernimmt.
// Gleichwertig sind dasselbe Gewerk und Kasse ↔ Einlass.
const SWAP_GROUPS = [['K', 'E']];
const swapWhen = (s) => `${+s.date.slice(8)}.${+s.date.slice(5, 7)}. (${{ tag: 'Tagschicht', mitte: 'Mittelschicht', abend: 'Abendschicht' }[s.kind] || s.kind}`;
function canTake(person, gw) {
  const mine = JSON.parse(person.gewerke || '[]');
  if (mine.includes(gw.id)) return true;
  const shorts = all('SELECT id,short FROM gewerke').filter(g => mine.includes(g.id)).map(g => g.short.toUpperCase());
  return SWAP_GROUPS.some(grp => grp.includes(gw.short.toUpperCase()) && shorts.some(x => grp.includes(x)));
}
// Arbeitszeit einer Person an einem Tag, die sich mit [a,e] überschneidet (andere Schichten)
function overlapOf(pid, date, shiftId, a, e) {
  for (const r of all("SELECT a.*,s.date,s.start,s.end,s.kind,g.id gid,g.name gname,g.lead_min,g.end_after_last FROM assignments a JOIN shifts s ON s.id=a.shift_id JOIN gewerke g ON g.id=a.gewerk_id WHERE a.person_id=? AND s.date=? AND s.id!=? AND a.status!='frei'", pid, date, shiftId)) {
    const sh = { id: r.shift_id, date: r.date, start: r.start, end: r.end, kind: r.kind }, g = { id: r.gid, lead_min: r.lead_min, end_after_last: r.end_after_last };
    const ra = toMin(arrival(sh, g, r)); let re = toMin(endOf(sh, g, r)); if (re <= ra) re += 1440;
    if (ra < e && a < re) return `${r.gname} ${toT(ra)}–${toT(re % 1440)}`;
  }
  return null;
}

function shiftView(s) {
  const gws = all('SELECT * FROM gewerke WHERE active=1 ORDER BY sort');
  const dem = Object.fromEntries(all('SELECT gewerk_id,count FROM demand WHERE shift_id=?', s.id).map(d => [d.gewerk_id, d.count]));
  const asgs = all('SELECT a.*,p.name person_name FROM assignments a LEFT JOIN people p ON p.id=a.person_id WHERE shift_id=? ORDER BY a.id', s.id);
  const [ws, we] = shiftWin(s);
  const perfs = all('SELECT time,title,audience FROM performances WHERE date=? ORDER BY time', s.date).filter(p => { const m = toMin(p.time); return m >= ws && m < we; });
  const g = gws.map(gw => {
    const a = asgs.filter(x => x.gewerk_id === gw.id).map(x => ({ ...x, arrive_calc: arrival(s, gw, x), end_calc: endOf(s, gw, x), hours: hoursOf(s, gw, x) }));
    const filled = a.filter(x => x.status !== 'frei' && x.person_id).length;
    const open = a.filter(x => x.status === 'frei').length, swap = a.filter(x => x.status === 'tausch').length;
    return { gewerk: gw, demand: dem[gw.id] ?? 0, assignments: a, filled, open, swap, missing: Math.max(0, (dem[gw.id] ?? 0) - filled - open) };
  });
  const checks = all('SELECT * FROM checks WHERE shift_id=?', s.id);
  const report = get('SELECT r.*,p.name person_name FROM reports r LEFT JOIN people p ON p.id=r.person_id WHERE shift_id=?', s.id);
  const todos = all('SELECT t.*,p.name done_name FROM todos t LEFT JOIN people p ON p.id=t.done_by WHERE shift_id=? ORDER BY done,id', s.id);
  const missing = g.reduce((n, x) => n + x.missing, 0);
  return { ...s, performances: perfs, gewerke: g, status: missing ? 'offen' : 'voll', missing, checks, report, todos, peak: isPeak(s.date), holiday: isHoliday(s.date) };
}

// Einlesen (Textliste/Excel) und Dienstplan-Planer: eigene Dateien, bekommen die Datenbank-Helfer
const importer = require('./importer.js')({ db, all, get, run, crypto, now, log, setting, setSetting });
const planner = require('./planer.js')({ all, get, run, setting, shiftView, gwWindow, slotTimes, log, now });

// ---------- Stunden / Warnungen ----------
function personStats(pid, month) {
  const rows = all(`SELECT a.*,s.date,s.start,s.end,s.kind,g.rate,g.name gname,g.id gid,g.lead_min,g.end_after_last FROM assignments a JOIN shifts s ON s.id=a.shift_id JOIN gewerke g ON g.id=a.gewerk_id
    WHERE a.person_id=? AND a.status!='frei' ${month ? 'AND substr(s.date,1,7)=?' : ''} ORDER BY s.date,s.start`, ...(month ? [pid, month] : [pid]));
  let hours = 0, pay = 0; const days = {}; const today = berlinNow().date, since = setting('checkin_since', today);
  const lines = rows.map(r => {
    const s = { id: r.shift_id, date: r.date, start: r.start, end: r.end, kind: r.kind }, gw = { id: r.gid, lead_min: r.lead_min, end_after_last: r.end_after_last };
    const rate = r.lock_rate ?? r.rate, h = hoursOf(s, gw, r); hours += h; pay += h * rate; days[r.date] = (days[r.date] || 0) + h;
    const pa = arrival(s, gw, r), pe = endOf(s, gw, r), flags = [];
    if (r.checkin_ts && !r.checkout_ts && r.date < today) flags.push('nicht ausgecheckt – Planende zählt');
    if (r.actual_start && minDiff(r.actual_start, pa) > 15) flags.push(`gekommen ${r.actual_start} statt ${pa}`);
    if (r.actual_end && Math.abs(minDiff(r.actual_end, pe)) > 15) flags.push(`Ende ${r.actual_end} statt ${pe}`);
    if (!r.checkin_ts && !r.actual_start && !r.actual_end && r.date >= since && r.date < today) flags.push('ohne Check-in');
    return { date: r.date, kind: r.kind, gewerk: r.gname, arrive: pa, start: r.actual_start || pa, end: r.actual_end || pe, hours: h, rate, pay: Math.round(h * rate * 100) / 100, holiday: isHoliday(r.date),
      source: r.checkin_ts ? 'checkin' : r.actual_start || r.actual_end ? 'manuell' : 'plan', checkin: !!r.checkin_ts, checkout: !!r.checkout_ts, flags };
  });
  const rules = setting('rules');
  const warnings = [];
  const p = get('SELECT * FROM people WHERE id=?', pid);
  if (p && month) {
    const limit = month.startsWith('2027') ? rules.minijob_2027 : rules.minijob_2026;
    if (p.employment === 'minijob' && pay > limit) warnings.push(`Minijob-Grenze ${limit} € überschritten (${pay.toFixed(0)} €)`);
    if (!p.fixed && hours > p.budget_month) warnings.push(`Monatsbudget ${p.budget_month} h überschritten (${hours.toFixed(1)} h)`);
    Object.entries(days).filter(([, h]) => h > rules.max_day_h).forEach(([d, h]) => warnings.push(`${d}: ${h.toFixed(1)} h am Tag (max. ${rules.max_day_h})`));
  }
  return { hours: Math.round(hours * 10) / 10, pay: Math.round(pay * 100) / 100, lines, warnings };
}

// ---------- Spielplan-Import: Google-Tabelle „Spielplan neu“ über GitHub (MonbijouTheater/monbijou-intern, stündlich) ----------
// Das Repo ist privat: Zugang über gespeicherten Schlüssel, GITHUB_TOKEN oder die GitHub-Anmeldung dieses Macs (gh).
const SP_URL = 'https://api.github.com/repos/MonbijouTheater/monbijou-intern/contents/spielplan.json?ref=main';
// Liefert { token, via }: via = woher der Schlüssel stammt (für verständliche Fehlermeldungen)
function githubToken() {
  if (setting('github_token', '')) return { token: setting('github_token', ''), via: 'den unter „GitHub-Zugang“ gespeicherten Schlüssel' };
  if (process.env.GITHUB_TOKEN) return { token: process.env.GITHUB_TOKEN, via: 'GITHUB_TOKEN' };
  for (const gh of ['gh', '/opt/homebrew/bin/gh', '/usr/local/bin/gh']) { try { const x = execFileSync(gh, ['auth', 'token'], { encoding: 'utf8', timeout: 10000, stdio: ['ignore', 'pipe', 'ignore'] }).trim(); if (x) return { token: x, via: 'die GitHub-Anmeldung dieses Server-Macs (gh)' }; } catch { } }
  return { token: '', via: '' };
}
const SP_GAST = muster.GAST_TITLE, SP_SONDER = /Vermietung|Party|Variet/i;
function spAudience(t, title) {
  const hut = { Jacob: 'Jacobhütte', Willhelm: 'Wilhelmhütte', Wilhelm: 'Wilhelmhütte' }[t.ort] || t.ort;
  const kind = SP_SONDER.test(title) ? 'Sonderfall' : SP_GAST.test(title) ? 'Gastspiel' : t.uhrzeit < '11:00' ? 'Kinder (Schule/Kita)' : / K$| K &|Kind\.|Kinder/.test(title) || t.uhrzeit < '17:00' ? 'Familie' : 'Erwachsene';
  return [hut, kind].filter(Boolean).join(' · ');
}
async function loadSpielplanNeu() {
  const { token, via } = githubToken();
  if (!token) throw new Error('Kein GitHub-Zugang für den Spielplan auf dem Server-Mac. Bitte Zugangsschlüssel eintragen (Button „GitHub-Zugang“).');
  let r;
  try { r = await fetch(SP_URL, { headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github.raw+json', 'user-agent': 'bijoubijou' }, signal: AbortSignal.timeout(20000) }); }
  catch (e) { throw new Error(`GitHub nicht erreichbar (${e.cause?.code || e.name || e.message}) – Internetverbindung prüfen`); }
  if (r.status === 401) throw new Error(`GitHub lehnt den Schlüssel ab (abgelaufen oder ungültig). Benutzt wurde ${via}. Bitte unter „GitHub-Zugang“ einen neuen Schlüssel eintragen.`);
  if (r.status === 403 || r.status === 404) throw new Error(`Der GitHub-Schlüssel hat keinen Zugriff auf „MonbijouTheater/monbijou-intern“. Benutzt wurde ${via}. Bitte unter „GitHub-Zugang“ einen Schlüssel mit Lesezugriff auf dieses Repo eintragen.`);
  if (!r.ok) throw new Error(`GitHub antwortet mit Fehler ${r.status}`);
  const data = await r.json();
  const found = [], seen = new Set();
  for (const t of data.termine || []) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(t.datum || '') || !/^\d{2}:\d{2}$/.test(t.uhrzeit || '')) continue;
    const title = (t.stuecke || []).map(x => String(x.titel || '').trim()).filter(Boolean).join(' & ') || 'Stück offen';
    const key = t.datum + t.uhrzeit + title;
    if (!seen.has(key)) { seen.add(key); found.push({ date: t.datum, time: t.uhrzeit, title, audience: spAudience(t, title) }); }
  }
  if (!found.length) throw new Error('„Spielplan neu“ enthält keine Termine – nichts geändert.');
  return { found, stand: data.stand };
}
// dry = nur vergleichen. Heute und früher bleibt alles, wie es ist (gelaufene Schichten und Stunden ändern sich nicht).
async function importSpielplan(pid, dry) {
  let src; try { src = await loadSpielplanNeu(); } catch (e) { return { ok: false, error: e.message }; }
  const tomorrow = addDays(berlinNow().date, 1);
  const found = src.found.filter(f => f.date >= tomorrow);
  const keep = new Set(found.map(f => f.date + f.time + f.title));
  const existing = all("SELECT id,date,time,title,source FROM performances WHERE date>=?", tomorrow);
  const have = new Set(existing.map(p => p.date + p.time + p.title));
  // Von Hand oder per CSV eingetragene Vorstellungen bleiben; alles andere richtet sich nach der Tabelle
  const stale = existing.filter(p => p.source === 'import' && !keep.has(p.date + p.time + p.title));
  const add = found.filter(f => !have.has(f.date + f.time + f.title));
  const fmt = p => `${p.date} ${p.time} ${p.title}`;
  if (dry) {
    // Für die Vorschau: Titeländerungen zur selben Zeit nicht als „neu + entfällt“ zählen
    const oldTimes = new Set(existing.map(p => p.date + p.time)), newTimes = new Set(found.map(f => f.date + f.time));
    const addReal = add.filter(f => !oldTimes.has(f.date + f.time)), goneReal = stale.filter(p => !newTimes.has(p.date + p.time));
    return { ok: true, dry: true, read: found.length, added: add.length, removed: stale.length, renamed: add.length - addReal.length, addList: addReal.map(fmt), removeList: goneReal.map(fmt), stand: src.stand };
  }
  for (const p of stale) run('DELETE FROM performances WHERE id=?', p.id);
  const ins = q('INSERT OR IGNORE INTO performances(date,time,title,audience,source) VALUES(?,?,?,?,?)');
  const upd = q("UPDATE performances SET audience=? WHERE date=? AND time=? AND title=? AND source='import'");
  let added = 0; found.forEach(f => { if (ins.run(f.date, f.time, f.title, f.audience, 'import').changes) added++; else upd.run(f.audience, f.date, f.time, f.title); });
  planCache.clear();
  const created = regenerateShifts(pid);
  log(pid, 'spielplan.import', `Spielplan neu (Stand ${src.stand}): ${found.length} ab morgen, ${added} neu, ${stale.length} entfernt, ${created} Schichten neu`);
  return { ok: true, read: found.length, added, removed: stale.length, shifts: created, stand: src.stand };
}

// ---------- Schichtplan aus der Google-Tabelle: über GitHub (MonbijouTheater/schichtplan-bijoubijou-feed, stündlich) ----------
// Das Repo holt die Tabelle stündlich als Excel-Datei (schichtplan.xlsx) und schreibt stand.json und protokoll.md.
// Übernommen wird wie bei „Schichtplan 1:1 übernehmen“ (importer.importExact): die Tabelle gilt.
const GS_REPO = 'MonbijouTheater/schichtplan-bijoubijou-feed';
const GS_BASE = (process.env.BB_TEST && process.env.BB_SCHICHTPLAN_URL) || `https://api.github.com/repos/${GS_REPO}/contents/`;
async function loadSchichtplanGoogle() {
  const { token, via } = githubToken();
  if (!token) throw new Error('Kein GitHub-Zugang auf dem Server-Mac. Bitte unter „Spielplan → GitHub-Zugang“ einen Schlüssel eintragen.');
  const file = async (name) => {
    let r;
    try { r = await fetch(GS_BASE + name + '?ref=main', { headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github.raw+json', 'user-agent': 'bijoubijou' }, signal: AbortSignal.timeout(30000) }); }
    catch (e) { throw new Error(`GitHub nicht erreichbar (${e.cause?.code || e.name || e.message}) – Internetverbindung prüfen`); }
    if (r.status === 401) throw new Error(`GitHub lehnt den Schlüssel ab (abgelaufen oder ungültig). Benutzt wurde ${via}. Bitte unter „Spielplan → GitHub-Zugang“ einen neuen Schlüssel eintragen.`);
    if (r.status === 403 || r.status === 404) throw new Error(`„${name}“ nicht gefunden. Entweder hat der GitHub-Schlüssel keinen Lesezugriff auf „${GS_REPO}“ (benutzt wurde ${via}; Schlüssel um dieses Repo erweitern), oder der Abruf von Google hat noch nie geklappt (im Repo „protokoll.md“ ansehen).`);
    if (!r.ok) throw new Error(`GitHub antwortet mit Fehler ${r.status}`);
    return Buffer.from(await r.arrayBuffer());
  };
  const [buf, standBuf] = await Promise.all([file('schichtplan.xlsx'), file('stand.json')]);
  let stand = {}; try { stand = JSON.parse(standBuf.toString('utf8')); } catch { }
  return { buf, stand };
}
// apply = übernehmen; seen = Stand, den die Vorschau gezeigt hat (hat sich die Tabelle seitdem geändert, erst neu prüfen)
async function importSchichtplanGoogle(pid, apply, seen) {
  const src = await loadSchichtplanGoogle();
  if (apply && seen && src.stand.stand && seen !== src.stand.stand) throw new Error('Die Google-Tabelle hat sich seit der Vorschau geändert. Bitte erst noch einmal „Prüfen“.');
  const r = importer.importExact(src.buf, apply);
  if (apply) log(pid, 'schichtplan.google', `Google-Tabelle (Stand ${src.stand.stand || '?'}) übernommen: ${r.shifts} Schichten, ${r.assignments} Einteilungen, ${r.changes.neu.length} neu, ${r.changes.zeit.length} Zeit geändert, ${r.changes.weg.length} entfernt`);
  return { ...r, stand: src.stand };
}

// Einmalige Umstellung auf die feste Zeitlogik (Vorläufe, Kassenende, Nachlauf, Schichtteilung)
if (!get("SELECT 1 FROM settings WHERE key='zeitlogik_v2'")) {
  setSetting('rules', { ...setting('rules'), after_min: 105, after_min_floor: 90, split_min: 360 });
  for (const [short, lead, endAfter] of [['K', 75, 30], ['E', 60, null], ['BA', 60, null], ['ADL', 120, null]]) run('UPDATE gewerke SET lead_min=?,end_after_last=? WHERE short=?', lead, endAfter, short);
  setSetting('zeitlogik_v2', true); setSetting('needs_generate', true);
}
// Einmalige Umstellung: ADL 90 min Vorlauf, Besetzung Kasse 1 / Einlass 1 (eine Person für beide Hütten) / BA 2 / ADL 1, Schichten höchstens 6 h
if (!get("SELECT 1 FROM settings WHERE key='zeitlogik_v3'")) {
  setSetting('rules', { ...setting('rules'), max_shift_min: 360 });
  run("UPDATE gewerke SET lead_min=90 WHERE short='ADL' AND lead_min=120");
  for (const [short, d, e, pk] of [['K', 1, 1, 1], ['E', 1, 1, 1], ['BA', 2, 2, 2], ['ADL', 1, 1, 1]]) run('UPDATE gewerke SET demand_day=?,demand_eve=?,demand_eve_peak=? WHERE short=?', d, e, pk, short);
  setSetting('zeitlogik_v3', true); setSetting('needs_generate', true);
}
// Einlass ist immer nur mit einer Person besetzt: Besetzung 1, wo nicht schon mehr Personen eingeteilt sind
if (!get("SELECT 1 FROM settings WHERE key='einlass1'")) {
  const e = get("SELECT id FROM gewerke WHERE short='E'");
  if (e) run("UPDATE demand SET count=1 WHERE gewerk_id=? AND count>1 AND (SELECT COUNT(*) FROM assignments a WHERE a.shift_id=demand.shift_id AND a.gewerk_id=demand.gewerk_id AND a.status!='frei')<=1", e.id);
  setSetting('einlass1', true);
}
// Einmalige Umstellung: Nachlauf zählt ab Ende des letzten Stücks (Beginn + Spieldauer 60 min), danach 90 min
if (!get("SELECT 1 FROM settings WHERE key='zeitlogik_v4'")) {
  setSetting('rules', { ...setting('rules'), play_min: 60, after_min: 90, after_min_floor: 90 });
  setSetting('zeitlogik_v4', true); setSetting('needs_generate', true);
}
// Einmalige Umstellung auf das Muster des Schichtplans Nov./Dez. 2026: ADL 120 min Vorlauf, Einlass/BA/ADL enden 105 min nach
// Beginn des letzten Stücks (Kasse 30), Teilung je Gewerk in der Mitte (Kasse ab 6 h, sonst ab 7,5 h), Schulvormittage nur ADL.
// Automatisch angelegte Schichten ohne Einteilung werden neu aufgebaut.
if (!get("SELECT 1 FROM settings WHERE key='zeitlogik_v5'")) {
  for (const [short, lead, endAfter, split] of [['K', 75, 30, 360], ['E', 60, 105, 450], ['BA', 60, 105, 450], ['ADL', 120, 105, 450]]) run('UPDATE gewerke SET lead_min=?,end_after_last=?,split_min=? WHERE short=?', lead, endAfter, split, short);
  setSetting('rules', { ...setting('rules'), split_mode: setting('rules').split_mode === 'off' ? 'off' : 'half', max_shift_min: 480, school_after_min: 120, no_school: ['12-23..01-03'] });
  for (const sh of all('SELECT id FROM shifts WHERE manual=0 AND id NOT IN (SELECT shift_id FROM assignments)')) { run('DELETE FROM demand WHERE shift_id=?', sh.id); run('DELETE FROM shifts WHERE id=?', sh.id); }
  setSetting('zeitlogik_v5', true); setSetting('needs_generate', true);
}
// Einmalige Umstellung auf das Muster des Schichtplans Dez. 2026 (muster.js): Einlass und BA je Hütte (Besetzung 1 je Hütte),
// Frühschicht mit einer ADL je Hütte. Automatisch angelegte Schichten ohne Einteilung werden neu aufgebaut.
if (!get("SELECT 1 FROM settings WHERE key='zeitlogik_v6'")) {
  run("UPDATE gewerke SET demand_day=1,demand_eve=1,demand_eve_peak=1 WHERE short IN ('E','BA')");
  for (const sh of all('SELECT id FROM shifts WHERE manual=0 AND id NOT IN (SELECT shift_id FROM assignments)')) { run('DELETE FROM demand WHERE shift_id=?', sh.id); run('DELETE FROM shifts WHERE id=?', sh.id); }
  planCache.clear(); setSetting('zeitlogik_v6', true); setSetting('needs_generate', true);
}
// Einmalige Umstellung: Gastspiele ohne BA, Vermietungen ohne eigenes Personal (muster.js). Schichten ohne Einteilung bekommen
// beim Neuberechnen die neue Besetzung; Tage nur mit Vermietung verlieren ihre leeren automatischen Schichten.
if (!get("SELECT 1 FROM settings WHERE key='zeitlogik_v7'")) { planCache.clear(); setSetting('zeitlogik_v7', true); setSetting('needs_generate', true); }
// Einmalige Umstellung: freigegebene Schichten bleiben bei der Person, bis jemand übernimmt
if (!get("SELECT 1 FROM settings WHERE key='tausch_v1'")) { run("UPDATE assignments SET status='tausch' WHERE status='frei' AND person_id IS NOT NULL"); setSetting('tausch_v1', true); }
for (const m of setting('hours_locked', [])) freezeMonth(m, true); // schon gesperrte Monate festschreiben (fehlende Werte)
if (!get("SELECT 1 FROM settings WHERE key='checkin_since'")) setSetting('checkin_since', berlinNow().date); // ab hier wird „ohne Check-in“ markiert
// Einmalig: Personal arbeitet erst ab 14.12.2026 mit der App (unter Einstellungen änderbar)
if (!get("SELECT 1 FROM settings WHERE key='checkin_since_v2'")) { if (setting('checkin_since') < '2026-12-14') setSetting('checkin_since', '2026-12-14'); setSetting('checkin_since_v2', true); }
if (setting('needs_generate')) { regenerateShifts(null); setSetting('needs_generate', false); }


// ---------- HTTP ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };
// schon beantwortet (z. B. 403 aus need()) → nichts mehr schreiben, sonst stürzt der Server ab
const json = (res, code, obj) => { if (res.headersSent) return; res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); };
const readBody = (req) => new Promise((ok) => { let b = ''; req.on('data', c => b += c); req.on('end', () => { try { ok(b ? JSON.parse(b) : {}); } catch { ok({}); } }); });
const cookies = (req) => Object.fromEntries((req.headers.cookie || '').split(';').map(c => c.trim().split('=')).filter(x => x[0]));

function auth(req) {
  const c = cookies(req);
  const tok = c.hp || new URL(req.url, 'http://x').searchParams.get('token');
  if (!tok) return null;
  return get('SELECT * FROM people WHERE token=? AND active=1', tok) || null;
}

// ---------- Anmeldeschutz ----------
// Echte Absender-Adresse: hinter einem Tunnel (cloudflared) kommt alles von 127.0.0.1, dann zählt der Kopf des Tunnels
const clientIp = (req) => { const ra = req.socket.remoteAddress || ''; const local = /^(::1|127\.|::ffff:127\.)/.test(ra); return (local && (req.headers['cf-connecting-ip'] || String(req.headers['x-forwarded-for'] || '').split(',')[0].trim())) || ra; };
const isHttps = (req) => req.headers['x-forwarded-proto'] === 'https' || /"scheme":"https"/.test(String(req.headers['cf-visitor'] || ''));
// Nach 5 falschen PINs von einer Adresse 15 min Pause; insgesamt höchstens 50 Fehlversuche in 15 min (gegen verteiltes Raten)
// ---------- Update: neueste Version von GitHub holen und neu starten ----------
const git = (...a) => execFileSync('git', a, { cwd: __dirname, encoding: 'utf8', timeout: 60000, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }).trim();
const gitOr = (fallback, ...a) => { try { return git(...a); } catch { return fallback; } };
const START_HEAD = gitOr('', 'rev-parse', 'HEAD');
function updateCheck() {
  if (!START_HEAD) throw new Error('Kein Git-Ordner – Update hier nicht möglich. Bitte einmal „bijoubijou starten“ doppelklicken.');
  if (gitOr('', 'branch', '--show-current') !== 'main') throw new Error('Diese Kopie ist nicht auf „main“ (z. B. „Version ausprobieren“) – hier kein Update.');
  try { git('fetch', '-q', 'origin', 'main'); } catch { throw new Error('Neue Version nicht abrufbar (kein Internet oder keine GitHub-Anmeldung).'); }
  const fmt = (h) => gitOr('', 'log', '-1', '--format=%h %s (%cd)', '--date=format:%d.%m.%Y %H:%M', h);
  const news = gitOr('', 'log', '--format=%s', 'HEAD..origin/main').split('\n').filter(Boolean);
  return { current: fmt('HEAD'), running: START_HEAD.slice(0, 7), news, pending: gitOr('', 'rev-parse', 'HEAD') !== START_HEAD };
}
function restartServer() {
  for (const c of clients) c.end();
  server.close(() => {
    // Startdatei mit Schleife (BB_RESTART=1) startet bei Code 75 neu; sonst selbst einen neuen Prozess starten
    if (process.env.BB_RESTART) process.exit(75);
    spawn(process.execPath, process.argv.slice(1), { cwd: process.cwd(), env: { ...process.env, BB_CHILD: '1' }, stdio: 'inherit' }).unref();
    process.exit(0);
  });
  server.closeAllConnections();
}

const LOGIN_WIN = 15 * 60000, fails = new Map(); let allFails = [];
function loginBlocked(ip) {
  const t = Date.now(), f = (fails.get(ip) || []).filter(x => t - x < LOGIN_WIN); fails.set(ip, f); allFails = allFails.filter(x => t - x < LOGIN_WIN);
  const until = f.length >= 5 ? f[f.length - 5] + LOGIN_WIN : allFails.length >= 50 ? allFails[allFails.length - 50] + LOGIN_WIN : 0;
  return until > t ? Math.ceil((until - t) / 60000) : 0;
}
function loginFailed(ip) { const t = Date.now(); fails.set(ip, [...(fails.get(ip) || []), t]); allFails.push(t); log(null, 'login.fail', ip); }
function loginOk(ip) { fails.delete(ip); }

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  const me = auth(req);
  const admin = me && me.role === 'admin';
  const body = ['POST', 'PUT', 'DELETE'].includes(req.method) ? await readBody(req) : {};
  const need = (cond, msg = 'Nicht erlaubt') => { if (!cond) { json(res, 403, { error: msg }); return false; } return true; };

  try {
    if (process.env.BB_TEST && p === '/__test/clock' && req.method === 'POST') { testClock = body.now || null; return json(res, 200, { ok: true, now: now() }); }
    // --- Login ---
    if (p === '/api/login' && req.method === 'POST') {
      const ip = clientIp(req), wait = loginBlocked(ip);
      if (wait) return json(res, 429, { error: `Zu viele falsche PINs. Bitte in ${wait} min erneut versuchen.` });
      const pin = String(body.pin || '').trim();
      const person = /^\d{4}$/.test(pin) ? get('SELECT * FROM people WHERE pin=? AND active=1', pin) : null;
      if (!person) { loginFailed(ip); return json(res, 401, { error: 'PIN unbekannt' }); }
      loginOk(ip);
      res.setHeader('set-cookie', `hp=${person.token}; Path=/; Max-Age=31536000; SameSite=Lax; HttpOnly${isHttps(req) ? '; Secure' : ''}`);
      log(person.id, 'login', '');
      return json(res, 200, { ok: true });
    }
    if (p === '/api/logout') { res.setHeader('set-cookie', `hp=; Path=/; Max-Age=0; HttpOnly${isHttps(req) ? '; Secure' : ''}`); return json(res, 200, { ok: true }); }
    if (p === '/api/me') return json(res, 200, me ? { ...me, pin: undefined, gewerke: JSON.parse(me.gewerke || '[]') } : null);

    // --- ICS (per Token) ---
    if (p === '/ics' || p.endsWith('.ics')) {
      if (!me) { res.writeHead(401); return res.end('token?'); }
      const st = personStats(me.id, null);
      const esc = s => String(s).replace(/[,;]/g, m => '\\' + m);
      let ics = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//bijoubijou//DE\r\nX-WR-CALNAME:Märchenhütten Schichten\r\n';
      for (const l of st.lines) {
        const d = l.date.replace(/-/g, ''); const endD = toMin(l.end) < toMin(l.arrive) ? addDays(l.date, 1).replace(/-/g, '') : d;
        ics += `BEGIN:VEVENT\r\nUID:${d}${l.arrive.replace(':', '')}${l.gewerk}@huettenplan\r\nDTSTART;TZID=Europe/Berlin:${d}T${l.arrive.replace(':', '')}00\r\nDTEND;TZID=Europe/Berlin:${endD}T${l.end.replace(':', '')}00\r\nSUMMARY:${esc(l.gewerk)} Märchenhütten\r\nDESCRIPTION:Kommzeit ${l.arrive} (${l.kind}schicht)\r\nLOCATION:Märchenhütten Monbijoupark\r\nEND:VEVENT\r\n`;
      }
      ics += 'END:VCALENDAR\r\n';
      res.writeHead(200, { 'content-type': 'text/calendar; charset=utf-8' }); return res.end(ics);
    }

    if (p.startsWith('/api/')) {
      if (!me) return json(res, 401, { error: 'Bitte anmelden' });

      // --- Events ---
      if (p === '/api/events') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
        res.write('data: {"type":"hello"}\n\n'); clients.add(res); req.on('close', () => clients.delete(res)); return;
      }

      // --- Stammdaten ---
      if (p === '/api/bootstrap') {
        const people = all('SELECT id,name,phone,email,role,employment,budget_month,budget_week,gewerke,main_gewerke,fixed,aliases,available_from,available_until,notes,active FROM people ORDER BY name').map(x => ({ ...x, gewerke: JSON.parse(x.gewerke || '[]'), main_gewerke: JSON.parse(x.main_gewerke || '[]'), phone: admin || x.id === me.id ? x.phone : (x.phone ? x.phone : ''), email: admin || x.id === me.id ? x.email : '' }));
        return json(res, 200, { me: { ...me, pin: undefined, weak_pin: me.role === 'admin' && me.pin === '1234', gewerke: JSON.parse(me.gewerke || '[]') }, people, gewerke: all('SELECT * FROM gewerke ORDER BY sort'), season: setting('season'), rules: setting('rules'), checkin_since: setting('checkin_since'), checklist: all('SELECT * FROM checklist ORDER BY gewerk_id,phase,sort') });
      }

      // --- Plan ---
      if (p === '/api/shifts' && req.method === 'GET') {
        const from = url.searchParams.get('from') || setting('season').start, to = url.searchParams.get('to') || setting('season').end;
        const shifts = all('SELECT * FROM shifts WHERE date>=? AND date<=? ORDER BY date,kind DESC', from, to).map(shiftView);
        const avail = all('SELECT * FROM availability WHERE date>=? AND date<=?', from, to);
        // Budget-Ampel je Person und Monat: ok / warn (>85 %) / bad (Budget oder Minijob-Grenze überschritten)
        const months = [...new Set(shifts.map(s => s.date.slice(0, 7)))];
        const budget = {};
        for (const pp of all('SELECT id,budget_month,fixed FROM people WHERE active=1')) for (const mo of months) {
          const st = personStats(pp.id, mo); const pct = pp.fixed ? 0 : st.hours / (pp.budget_month || 1); // „Schichten fix“: Kontingent = die eingetragenen Schichten
          budget[`${pp.id}:${mo}`] = { hours: st.hours, level: st.warnings.length || pct > 1 ? 'bad' : pct > 0.85 ? 'warn' : 'ok' };
        }
        return json(res, 200, { shifts, availability: avail, budget });
      }
      const ms = p.match(/^\/api\/shifts\/(\d+)$/);
      if (ms) {
        const s = get('SELECT * FROM shifts WHERE id=?', ms[1]); if (!s) return json(res, 404, {});
        if (req.method === 'GET') return json(res, 200, shiftView(s));
        if ((req.method === 'PUT' || req.method === 'DELETE') && admin && monthLocked(s.date)) return json(res, 400, { error: LOCKED_MSG });
        if (req.method === 'PUT' && need(admin)) {
          run('UPDATE shifts SET start=?,end=?,note=?,manual=1 WHERE id=?', body.start || s.start, body.end || s.end, body.note ?? s.note, s.id);
          if (body.demand) for (const [g, c] of Object.entries(body.demand)) run('INSERT INTO demand(shift_id,gewerk_id,count) VALUES(?,?,?) ON CONFLICT DO UPDATE SET count=excluded.count', s.id, g, c);
          log(me.id, 'shift.edit', `${s.date} ${s.kind}`); broadcast({ type: 'shifts' }); return json(res, 200, shiftView(s));
        }
        if (req.method === 'DELETE' && need(admin)) { run('DELETE FROM assignments WHERE shift_id=?', s.id); run('DELETE FROM demand WHERE shift_id=?', s.id); run('DELETE FROM shifts WHERE id=?', s.id); log(me.id, 'shift.delete', `${s.date} ${s.kind}`); broadcast({ type: 'shifts' }); return json(res, 200, { ok: true }); }
      }
      // Arbeitsplatz (Platz eines Gewerks) in einer Schicht hinzufügen (delta +1) oder entfernen (delta -1)
      const mslot = p.match(/^\/api\/shifts\/(\d+)\/slots$/);
      if (mslot && req.method === 'POST' && need(admin)) {
        const s = get('SELECT * FROM shifts WHERE id=?', mslot[1]), g = get('SELECT * FROM gewerke WHERE id=?', body.gewerk_id);
        if (!s || !g) return json(res, 400, { error: 'Schicht/Arbeitsplatz fehlt' });
        if (monthLocked(s.date)) return json(res, 400, { error: LOCKED_MSG });
        const cur = get('SELECT count FROM demand WHERE shift_id=? AND gewerk_id=?', s.id, g.id)?.count ?? 0;
        if (body.delta < 0) {
          if (cur <= 0) return json(res, 400, { error: `Kein ${g.name}-Platz in dieser Schicht` });
          const sv = shiftView(s).gewerke.find(x => x.gewerk.id === g.id);
          if (!sv.missing) { // kein unbesetzter Platz: freigegebenen, sonst letzten eingeteilten Eintrag mit entfernen
            const a = sv.assignments.filter(x => x.status === 'frei').pop() || sv.assignments[sv.assignments.length - 1];
            if (a) run('DELETE FROM assignments WHERE id=?', a.id);
          }
        }
        run('INSERT INTO demand(shift_id,gewerk_id,count) VALUES(?,?,?) ON CONFLICT DO UPDATE SET count=excluded.count', s.id, g.id, body.delta < 0 ? cur - 1 : cur + 1);
        log(me.id, body.delta < 0 ? 'shift.slot.remove' : 'shift.slot.add', `${g.name} ${s.date} (${s.kind})`); broadcast({ type: 'shifts' });
        return json(res, 200, shiftView(s));
      }
      if (p === '/api/shifts' && req.method === 'POST' && need(admin)) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(body.date || '')) return json(res, 400, { error: 'Datum fehlt (JJJJ-MM-TT)' });
        if (monthLocked(body.date)) return json(res, 400, { error: LOCKED_MSG });
        if (get('SELECT 1 FROM shifts WHERE date=? AND kind=?', body.date, body.kind || 'abend')) return json(res, 400, { error: 'Diese Schicht gibt es an dem Tag schon' });
        const r = run('INSERT INTO shifts(date,kind,start,end,manual,note) VALUES(?,?,?,?,1,?)', body.date, body.kind || 'abend', body.start || '17:00', body.end || '23:00', body.note || '');
        const sid = Number(r.lastInsertRowid);
        for (const g of all('SELECT * FROM gewerke WHERE active=1')) run('INSERT INTO demand VALUES(?,?,?)', sid, g.id, body.kind === 'tag' ? g.demand_day : (isPeak(body.date) ? g.demand_eve_peak : g.demand_eve));
        log(me.id, 'shift.create', `${body.date} ${body.kind}`); broadcast({ type: 'shifts' }); return json(res, 200, shiftView(get('SELECT * FROM shifts WHERE id=?', sid)));
      }
      if (p === '/api/shifts/regenerate' && req.method === 'POST' && need(admin)) { const n = regenerateShifts(me.id); broadcast({ type: 'shifts' }); return json(res, 200, { created: n }); }

      // --- Zuweisungen ---
      if (p === '/api/assign' && req.method === 'POST') {
        const s = get('SELECT * FROM shifts WHERE id=?', body.shift_id); const gw = get('SELECT * FROM gewerke WHERE id=?', body.gewerk_id);
        if (!s || !gw) return json(res, 400, { error: 'Schicht/Gewerk fehlt' });
        if (monthLocked(s.date)) return json(res, 400, { error: LOCKED_MSG });
        const pid = admin && body.person_id ? body.person_id : me.id;
        const person = get('SELECT * FROM people WHERE id=?', pid);
        if (!admin && !(body.take_id ? canTake(person, gw) : JSON.parse(person.gewerke || '[]').includes(gw.id))) return json(res, 403, { error: body.take_id ? `Diese Schicht kannst du nicht übernehmen (${gw.name})` : 'Dieses Gewerk ist dir nicht zugeordnet' });
        if (get("SELECT 1 FROM assignments WHERE shift_id=? AND person_id=? AND status!='frei'", s.id, pid)) return json(res, 400, { error: 'Person ist in dieser Schicht schon eingeteilt' });
        if (body.take_id) { // freie Schicht übernehmen
          const a = get("SELECT * FROM assignments WHERE id=? AND status IN ('frei','tausch')", body.take_id); if (!a) return json(res, 400, { error: 'Schicht wird nicht mehr zum Tausch angeboten' });
          if (a.person_id === pid) return json(res, 400, { error: 'Das ist deine eigene Schicht' });
          if (!admin) { // keine Überschneidung mit einer anderen eigenen Schicht am selben Tag
            const g = get('SELECT * FROM gewerke WHERE id=?', a.gewerk_id), ra = toMin(arrival(s, g, a)); let re = toMin(endOf(s, g, a)); if (re <= ra) re += 1440;
            const clash = overlapOf(pid, s.date, s.id, ra, re); if (clash) return json(res, 400, { error: `Du arbeitest zu der Zeit schon (${clash})` });
          }
          const mode = setting('rules').swap_mode, from = get('SELECT name FROM people WHERE id=?', a.person_id)?.name;
          // Zeiten (Kommzeit/Ende laut Plan) gehören zum Platz und bleiben erhalten
          run('UPDATE assignments SET person_id=?,status=?,released_by=?,note=? WHERE id=?', pid, mode === 'approve' && !admin ? 'angefragt' : 'fest', a.person_id, '', a.id);
          log(me.id, 'shift.take', `${person.name} übernimmt ${gw.name} am ${s.date} (${s.kind})${from ? ' von ' + from : ''}`);
          run('INSERT INTO messages(channel,person_id,text,ts) VALUES(?,?,?,?)', 'allgemein', me.id, `✅ Getauscht: ${person.name} übernimmt ${gw.name} am ${swapWhen(s)})${from ? ' von ' + from : ''}.`, now()); broadcast({ type: 'chat' });
        } else {
          const dem = get('SELECT count FROM demand WHERE shift_id=? AND gewerk_id=?', s.id, gw.id)?.count ?? 0;
          const filled = get("SELECT count(*) n FROM assignments WHERE shift_id=? AND gewerk_id=? AND status!='frei'", s.id, gw.id).n;
          if (!admin && filled >= dem) return json(res, 400, { error: 'Dieses Gewerk ist in der Schicht schon voll besetzt' });
          const st = slotTimes(s, gw);
          run('INSERT INTO assignments(shift_id,gewerk_id,person_id,status,arrive,plan_end,created) VALUES(?,?,?,?,?,?,?)', s.id, gw.id, pid, 'fest', st?.[0] ?? null, st?.[1] ?? null, now());
          log(me.id, 'shift.assign', `${person.name} → ${gw.name} ${s.date} (${s.kind})`);
        }
        const st = personStats(pid, s.date.slice(0, 7));
        broadcast({ type: 'shifts' }); return json(res, 200, { ok: true, warnings: st.warnings });
      }
      const ma = p.match(/^\/api\/assign\/(\d+)$/);
      if (ma) {
        const a = get('SELECT * FROM assignments WHERE id=?', ma[1]); if (!a) return json(res, 404, {});
        const s = get('SELECT * FROM shifts WHERE id=?', a.shift_id); const gw = get('SELECT name,short FROM gewerke WHERE id=?', a.gewerk_id);
        if (!admin && a.person_id !== me.id) return json(res, 403, { error: 'Nicht deine Schicht' });
        if (monthLocked(s.date) && (req.method === 'DELETE' || ['times', 'checkin', 'checkout', 'release', 'approve'].includes(body.action))) return json(res, 400, { error: LOCKED_MSG });
        if (req.method === 'PUT' && (body.action === 'checkin' || body.action === 'checkout')) { // Ein-/Auschecken mit der Uhrzeit des Servers
          if (a.person_id !== me.id) return json(res, 403, { error: 'Ein- und Auschecken kann nur die Person selbst' });
          if (a.status === 'frei') return json(res, 400, { error: 'Diese Schicht ist frei' });
          const g = get('SELECT * FROM gewerke WHERE id=?', a.gewerk_id), n = berlinNow(), plan = toMin(arrival(s, g, a)); let pe = toMin(endOf(s, g, a)); if (pe <= plan) pe += 1440;
          // am Folgetag (nach Mitternacht) nur bis 6 Uhr, sonst nur am Schichttag
          let cur = toMin(n.hm); if (n.date === addDays(s.date, 1) && cur < 360) cur += 1440; else if (n.date !== s.date) return json(res, 400, { error: body.action === 'checkin' ? 'Einchecken geht nur am Schichttag' : 'Auschecken geht nur am Schichttag – es zählt das Planende' });
          if (body.action === 'checkin') {
            if (a.checkin_ts) return json(res, 400, { error: 'Du bist schon eingecheckt' });
            if (cur < plan - 30) return json(res, 400, { error: `Einchecken geht ab ${toT(plan - 30)} (30 Min. vor deiner Kommzeit ${toT(plan)})` });
            if (cur > pe) return json(res, 400, { error: 'Die Schicht ist schon vorbei – bitte der Produktion Bescheid geben' });
            const start = cur < plan ? toT(plan) : toT(cur % 1440); // früher kommen zählt ab Kommzeit laut Plan
            run('UPDATE assignments SET actual_start=?,checkin_ts=? WHERE id=?', start, now(), a.id);
            log(me.id, 'shift.checkin', `${gw.name} ${s.date} (${s.kind}) eingecheckt ${n.hm}, zählt ab ${start}`);
          } else {
            if (!a.checkin_ts) return json(res, 400, { error: 'Bitte zuerst einchecken' });
            if (a.checkout_ts) return json(res, 400, { error: 'Du bist schon ausgecheckt' });
            const st = toMin(a.actual_start || toT(plan)), end = toT(Math.max(cur, st >= plan - 30 ? st : st + 1440) % 1440);
            run('UPDATE assignments SET actual_end=?,checkout_ts=? WHERE id=?', end, now(), a.id);
            log(me.id, 'shift.checkout', `${gw.name} ${s.date} (${s.kind}) ausgecheckt ${end}`);
          }
          broadcast({ type: 'shifts' }); return json(res, 200, { ok: true });
        }
        if (req.method === 'DELETE') { run('DELETE FROM assignments WHERE id=?', a.id); log(me.id, 'shift.unassign', `${gw.name} ${s.date} (${s.kind}) entfernt`); broadcast({ type: 'shifts' }); return json(res, 200, { ok: true }); }
        if (req.method === 'PUT') {
          if (body.action === 'release') { // zum Tausch anbieten: Person bleibt eingeteilt, bis jemand übernimmt
            if (a.status !== 'fest') return json(res, 400, { error: 'Nur feste Einteilungen können zum Tausch angeboten werden' });
            run("UPDATE assignments SET status='tausch',note=? WHERE id=?", body.note || '', a.id); const pn = get('SELECT name FROM people WHERE id=?', a.person_id)?.name;
            const alt = SWAP_GROUPS.find(g => g.includes(String(gw.short).toUpperCase())), wer = alt ? alt.map(x => get('SELECT name FROM gewerke WHERE short=?', x)?.name || x).join(' oder ') : gw.name;
            log(me.id, 'shift.release', `${pn} bietet ${gw.name} am ${s.date} (${s.kind}) zum Tausch an`);
            run('INSERT INTO messages(channel,person_id,text,ts) VALUES(?,?,?,?)', 'allgemein', me.id, `🔄 Tausch gesucht: ${gw.name} am ${swapWhen(s)}${a.arrive ? ', ab ' + a.arrive : ''}) – ${pn} bleibt eingeteilt, bis jemand (${wer}) unter „Offen“ übernimmt.${body.note ? ' ' + body.note : ''}`, now()); broadcast({ type: 'chat' });
          }
          else if (body.action === 'withdraw') { // Angebot zurückziehen
            if (a.status !== 'tausch') return json(res, 400, { error: 'Diese Schicht wird nicht zum Tausch angeboten' });
            run("UPDATE assignments SET status='fest',note='' WHERE id=?", a.id); log(me.id, 'shift.withdraw', `${gw.name} ${s.date} (${s.kind}) nicht mehr zum Tausch`);
          }
          else if (body.action === 'approve' && need(admin)) { run("UPDATE assignments SET status='fest' WHERE id=?", a.id); log(me.id, 'shift.approve', `${gw.name} ${s.date}`); }
          else if (body.action === 'times') {
            if (!admin && a.checkin_ts) return json(res, 400, { error: 'Nach dem Einchecken ändert nur die Produktion die Zeiten' }); run('UPDATE assignments SET arrive=?,actual_start=?,actual_end=? WHERE id=?', body.arrive || null, body.actual_start || null, body.actual_end || null, a.id); log(me.id, 'shift.times', `${gw.name} ${s.date}: ${body.actual_start || '-'}–${body.actual_end || '-'}`); }
          broadcast({ type: 'shifts' }); return json(res, 200, { ok: true });
        }
      }

      // --- Verfügbarkeit ---
      if (p === '/api/availability' && req.method === 'POST') {
        const pid = admin && body.person_id ? body.person_id : me.id;
        if (!body.status) run('DELETE FROM availability WHERE person_id=? AND date=?', pid, body.date);
        else run('INSERT INTO availability VALUES(?,?,?,?) ON CONFLICT DO UPDATE SET status=excluded.status,note=excluded.note', pid, body.date, body.status, body.note || '');
        broadcast({ type: 'shifts' }); return json(res, 200, { ok: true });
      }
      if (p === '/api/availability') return json(res, 200, all('SELECT * FROM availability WHERE person_id=?', me.id));

      // --- Einlesen (Textliste / Excel) und Dienstplan-Vorschlag ---
      if (p === '/api/import/people' && req.method === 'POST' && need(admin)) { const r = importer.importPeopleText(String(body.text || ''), !!body.apply); if (body.apply) broadcast({ type: 'people' }); return json(res, 200, r); }
      if (p === '/api/import/xlsx' && req.method === 'POST' && need(admin)) {
        let r; try { r = importer.importXlsx(Buffer.from(String(body.file || ''), 'base64'), !!body.apply); } catch (e) { return json(res, 400, { error: e.message }); }
        if (body.apply) { broadcast({ type: 'people' }); broadcast({ type: 'shifts' }); } return json(res, 200, r);
      }
      if (p === '/api/import/staff' && req.method === 'POST' && need(admin)) {
        let r; try { r = importer.importStaff(Buffer.from(String(body.file || ''), 'base64'), !!body.apply); } catch (e) { return json(res, 400, { error: e.message }); }
        if (body.apply) { broadcast({ type: 'people' }); broadcast({ type: 'shifts' }); } return json(res, 200, r);
      }
      if (p === '/api/import/exact' && req.method === 'POST' && need(admin)) {
        let r; try { r = importer.importExact(Buffer.from(String(body.file || ''), 'base64'), !!body.apply); } catch (e) { return json(res, 400, { error: e.message }); }
        if (body.apply) { planCache.clear(); broadcast({ type: 'people' }); broadcast({ type: 'shifts' }); } return json(res, 200, r);
      }
      if (p === '/api/import/google' && req.method === 'POST' && need(admin)) {
        let r; try { r = await importSchichtplanGoogle(me.id, !!body.apply, body.stand); } catch (e) { log(me.id, 'schichtplan.google.fehler', e.message); return json(res, 400, { error: e.message }); }
        if (body.apply) { planCache.clear(); broadcast({ type: 'people' }); broadcast({ type: 'shifts' }); } return json(res, 200, r);
      }
      if (p === '/api/plan/propose' && req.method === 'POST' && need(admin)) return json(res, 200, planner.propose(body));
      if (p === '/api/plan/apply' && req.method === 'POST' && need(admin)) { const r = planner.apply(body.proposals || [], me.id); broadcast({ type: 'shifts' }); return json(res, 200, r); }

      // --- Leute ---
      if (p === '/api/people' && req.method === 'POST' && need(admin)) {
        const pin = body.pin || String(Math.floor(1000 + Math.random() * 9000));
        if (get('SELECT 1 FROM people WHERE pin=?', pin)) return json(res, 400, { error: 'PIN schon vergeben' });
        const r = run('INSERT INTO people(name,phone,email,pin,token,role,employment,budget_month,budget_week,gewerke,main_gewerke,fixed,aliases,available_from,available_until,notes,created) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', body.name, body.phone || '', body.email || '', pin, crypto.randomBytes(12).toString('hex'), body.role || 'staff', body.employment || 'minijob', body.budget_month ?? 40, body.budget_week ?? 20, JSON.stringify(body.gewerke || []), JSON.stringify(body.main_gewerke || []), body.fixed ? 1 : 0, body.aliases || '', body.available_from || '', body.available_until || '', body.notes || '', now());
        log(me.id, 'person.create', body.name); broadcast({ type: 'people' }); return json(res, 200, { id: Number(r.lastInsertRowid), pin });
      }
      const mp = p.match(/^\/api\/people\/(\d+)$/);
      if (mp) {
        const id = Number(mp[1]); const pr = get('SELECT * FROM people WHERE id=?', id); if (!pr) return json(res, 404, {});
        if (req.method === 'GET') { if (!admin && id !== me.id) return json(res, 403, {}); return json(res, 200, { ...pr, gewerke: JSON.parse(pr.gewerke || '[]'), pin: admin || id === me.id ? pr.pin : undefined, token: id === me.id || admin ? pr.token : undefined }); }
        if (req.method === 'PUT') {
          const np = String(body.pin ?? '').trim();
          if (np) {
            if (!/^\d{4}$/.test(np)) return json(res, 400, { error: 'PIN muss aus 4 Ziffern bestehen' });
            if (get('SELECT 1 FROM people WHERE pin=? AND id<>?', np, id)) return json(res, 400, { error: 'PIN schon vergeben' });
          }
          body.pin = np || undefined;
          if (admin) run('UPDATE people SET name=?,phone=?,email=?,role=?,employment=?,budget_month=?,budget_week=?,gewerke=?,main_gewerke=?,fixed=?,aliases=?,available_from=?,available_until=?,notes=?,active=?,pin=? WHERE id=?', body.name ?? pr.name, body.phone ?? pr.phone, body.email ?? pr.email, body.role ?? pr.role, body.employment ?? pr.employment, body.budget_month ?? pr.budget_month, body.budget_week ?? pr.budget_week, JSON.stringify(body.gewerke ?? JSON.parse(pr.gewerke || '[]')), JSON.stringify(body.main_gewerke ?? JSON.parse(pr.main_gewerke || '[]')), body.fixed != null ? (body.fixed ? 1 : 0) : pr.fixed, body.aliases ?? pr.aliases, body.available_from ?? pr.available_from, body.available_until ?? pr.available_until, body.notes ?? pr.notes, body.active ?? pr.active, body.pin ?? pr.pin, id);
          else if (id === me.id) run('UPDATE people SET phone=?,email=?,pin=? WHERE id=?', body.phone ?? pr.phone, body.email ?? pr.email, body.pin ?? pr.pin, id);
          else return json(res, 403, {});
          log(me.id, 'person.edit', pr.name); broadcast({ type: 'people' }); return json(res, 200, { ok: true });
        }
        if (req.method === 'DELETE' && need(admin)) { run('UPDATE people SET active=0 WHERE id=?', id); log(me.id, 'person.deactivate', pr.name); broadcast({ type: 'people' }); return json(res, 200, { ok: true }); }
      }

      // --- Stunden ---
      if (p === '/api/hours') {
        const month = url.searchParams.get('month');
        const ids = admin ? all('SELECT id,name,employment,budget_month,fixed FROM people WHERE active=1 ORDER BY name') : [{ id: me.id, name: me.name, employment: me.employment, budget_month: me.budget_month, fixed: me.fixed }];
        const locked = monthLocked(month);
        return json(res, 200, ids.map(pp => { const st = personStats(pp.id, month); return { ...pp, ...st, locked, budget_month: pp.fixed ? st.hours : pp.budget_month }; })); // fix: Budget = Summe der Schichten
      }
      if (p === '/api/hours/lock' && req.method === 'PUT' && need(admin)) { // Monat freigeben = Zeiten sperren
        const month = String(body.month || ''); if (!/^\d{4}-\d{2}$/.test(month)) return json(res, 400, { error: 'Monat fehlt' });
        const l = setting('hours_locked', []).filter(x => x !== month); if (body.locked) l.push(month); setSetting('hours_locked', l.sort()); freezeMonth(month, !!body.locked);
        log(me.id, 'hours.lock', `${month} ${body.locked ? 'freigegeben und gesperrt' : 'Freigabe aufgehoben'}`); broadcast({ type: 'shifts' }); return json(res, 200, { ok: true });
      }
      if (p === '/api/hours.csv' && need(admin)) {
        const month = url.searchParams.get('month');
        let csv = 'Name;Beschäftigung;Datum;Schicht;Gewerk;Beginn;Ende;Stunden;Satz;Betrag;Sonn/Feiertag;Erfassung;Hinweis\n';
        for (const pp of all('SELECT id,name,employment FROM people WHERE active=1 ORDER BY name')) for (const l of personStats(pp.id, month).lines) csv += `${pp.name};${pp.employment};${l.date};${l.kind};${l.gewerk};${l.start};${l.end};${String(l.hours).replace('.', ',')};${String(l.rate).replace('.', ',')};${String(l.pay).replace('.', ',')};${l.holiday ? 'ja' : ''};${{ checkin: 'Check-in', manuell: 'manuell', plan: 'Plan' }[l.source]};${l.flags.join(', ')}\n`;
        res.writeHead(200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="stunden-${month || 'alle'}.csv"` }); return res.end('﻿' + csv);
      }

      // --- Chat ---
      if (p === '/api/messages') {
        if (req.method === 'GET') { const ch = url.searchParams.get('channel') || 'allgemein'; return json(res, 200, all('SELECT m.*,p.name FROM messages m LEFT JOIN people p ON p.id=m.person_id WHERE channel=? ORDER BY m.id DESC LIMIT 200', ch).reverse()); }
        if (req.method === 'POST') { if (!body.text?.trim()) return json(res, 400, {}); run('INSERT INTO messages(channel,person_id,text,ts,pinned) VALUES(?,?,?,?,?)', body.channel || 'allgemein', me.id, body.text.trim(), now(), admin && body.pinned ? 1 : 0); broadcast({ type: 'chat', channel: body.channel || 'allgemein' }); return json(res, 200, { ok: true }); }
      }
      if (p === '/api/channels') return json(res, 200, all("SELECT channel, count(*) n, max(ts) last FROM messages GROUP BY channel ORDER BY last DESC"));
      const mm = p.match(/^\/api\/messages\/(\d+)$/);
      if (mm && req.method === 'DELETE') { const m = get('SELECT * FROM messages WHERE id=?', mm[1]); if (m && (admin || m.person_id === me.id)) run('DELETE FROM messages WHERE id=?', m.id); broadcast({ type: 'chat' }); return json(res, 200, { ok: true }); }
      if (mm && req.method === 'PUT' && need(admin)) { run('UPDATE messages SET pinned=? WHERE id=?', body.pinned ? 1 : 0, mm[1]); broadcast({ type: 'chat' }); return json(res, 200, { ok: true }); }

      // --- Checkliste / Todos / Bericht ---
      if (p === '/api/check' && req.method === 'POST') { if (body.done) run('INSERT OR REPLACE INTO checks VALUES(?,?,?,?)', body.shift_id, body.item_id, me.id, now()); else run('DELETE FROM checks WHERE shift_id=? AND item_id=?', body.shift_id, body.item_id); broadcast({ type: 'shifts' }); return json(res, 200, { ok: true }); }
      if (p === '/api/todos' && req.method === 'POST') { run('INSERT INTO todos(gewerk_id,shift_id,text,created_by,ts) VALUES(?,?,?,?,?)', body.gewerk_id || null, body.shift_id || null, body.text, me.id, now()); log(me.id, 'todo.create', body.text); broadcast({ type: 'shifts' }); return json(res, 200, { ok: true }); }
      if (p === '/api/todos' && req.method === 'GET') return json(res, 200, all('SELECT t.*,p.name done_name,s.date,s.kind FROM todos t LEFT JOIN people p ON p.id=t.done_by LEFT JOIN shifts s ON s.id=t.shift_id ORDER BY done,t.id DESC'));
      const mt = p.match(/^\/api\/todos\/(\d+)$/);
      if (mt && req.method === 'PUT') { run('UPDATE todos SET done=?,done_by=?,done_ts=? WHERE id=?', body.done ? 1 : 0, body.done ? me.id : null, body.done ? now() : null, mt[1]); broadcast({ type: 'shifts' }); return json(res, 200, { ok: true }); }
      if (mt && req.method === 'DELETE') { run('DELETE FROM todos WHERE id=?', mt[1]); broadcast({ type: 'shifts' }); return json(res, 200, { ok: true }); }
      if (p === '/api/report' && req.method === 'POST') { run('INSERT INTO reports(shift_id,person_id,text,visitors,cash,incidents,ts) VALUES(?,?,?,?,?,?,?) ON CONFLICT(shift_id) DO UPDATE SET person_id=excluded.person_id,text=excluded.text,visitors=excluded.visitors,cash=excluded.cash,incidents=excluded.incidents,ts=excluded.ts', body.shift_id, me.id, body.text || '', body.visitors ?? null, body.cash ?? null, body.incidents || '', now()); log(me.id, 'report', `Schichtbericht ${body.shift_id}`); broadcast({ type: 'shifts' }); return json(res, 200, { ok: true }); }
      if (p === '/api/reports') return json(res, 200, all('SELECT r.*,p.name,s.date,s.kind FROM reports r LEFT JOIN people p ON p.id=r.person_id JOIN shifts s ON s.id=r.shift_id ORDER BY s.date DESC'));

      // --- Spielplan ---
      if (p === '/api/performances' && req.method === 'GET') return json(res, 200, all('SELECT * FROM performances ORDER BY date,time'));
      if (p === '/api/performances' && req.method === 'POST' && need(admin)) {
        if (body.csv) { let n = 0; for (const line of body.csv.split('\n')) { const [d, t, ti, a] = line.split(/[;|\t]/).map(x => x?.trim()); if (/^\d{4}-\d{2}-\d{2}$/.test(d || '') && /^\d{2}:\d{2}$/.test(t || '')) n += run('INSERT OR IGNORE INTO performances(date,time,title,audience,source) VALUES(?,?,?,?,?)', d, t, ti || '', a || '', 'manuell').changes; } const c = regenerateShifts(me.id); log(me.id, 'spielplan.csv', `${n} Termine`); broadcast({ type: 'shifts' }); return json(res, 200, { added: n, shifts: c }); }
        run('INSERT OR IGNORE INTO performances(date,time,title,audience,source) VALUES(?,?,?,?,?)', body.date, body.time, body.title, body.audience || '', 'manuell'); regenerateShifts(me.id); broadcast({ type: 'shifts' }); return json(res, 200, { ok: true });
      }
      const mpf = p.match(/^\/api\/performances\/(\d+)$/);
      if (mpf && req.method === 'DELETE' && need(admin)) { run('DELETE FROM performances WHERE id=?', mpf[1]); broadcast({ type: 'shifts' }); return json(res, 200, { ok: true }); }
      if (p === '/api/performances/import' && req.method === 'POST' && need(admin)) { const r = await importSpielplan(me.id, !!body.dry); if (!body.dry) broadcast({ type: 'shifts' }); return json(res, 200, r); }
      if (p === '/api/performances/token' && req.method === 'PUT' && need(admin)) { setSetting('github_token', String(body.token || '').trim()); log(me.id, 'spielplan.token', body.token ? 'gesetzt' : 'entfernt'); return json(res, 200, { ok: true }); }

      // --- Update ---
      if (p === '/api/update' && need(admin)) {
        const info = updateCheck();
        if (req.method === 'GET') return json(res, 200, info);
        if (req.method === 'POST') {
          if (info.news.length) { try { git('merge', '-q', '--ff-only', 'origin/main'); } catch (e) { throw new Error('Update nicht möglich: lokale Änderungen im Ordner. ' + String(e.stderr || '').trim()); } }
          if (gitOr('', 'rev-parse', 'HEAD') === START_HEAD) return json(res, 200, { updated: false, current: info.current });
          log(me.id, 'update', gitOr('', 'log', '-1', '--format=%h %s'));
          broadcast({ type: 'reload' });
          json(res, 200, { updated: true, news: info.news });
          return setTimeout(restartServer, 300);
        }
      }

      // --- Einstellungen ---
      if (p === '/api/settings' && req.method === 'PUT' && need(admin)) {
        if (body.rules) { setSetting('rules', { ...setting('rules'), ...body.rules }); regenerateShifts(me.id); }
        if (body.season) setSetting('season', { ...setting('season'), ...body.season });
        if (body.checkin_since !== undefined) { if (!/^\d{4}-\d{2}-\d{2}$/.test(body.checkin_since)) return json(res, 400, { error: 'Bitte ein Datum wählen' }); setSetting('checkin_since', body.checkin_since); }
        if (body.gewerke) for (const g of body.gewerke) { if (g.id) run('UPDATE gewerke SET name=?,short=?,rate=?,lead_min=?,lead_handover_min=?,end_after_last=?,split_min=?,demand_day=?,demand_eve=?,demand_eve_peak=?,color=?,sort=?,active=? WHERE id=?', g.name, g.short, g.rate, g.lead_min, g.lead_handover_min ?? 0, g.end_after_last ?? null, g.split_min ?? null, g.demand_day, g.demand_eve, g.demand_eve_peak, g.color, g.sort ?? 0, g.active ?? 1, g.id); else { const r = run('INSERT INTO gewerke(name,short,rate,lead_min,lead_handover_min,end_after_last,split_min,demand_day,demand_eve,demand_eve_peak,color,sort) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)', g.name, g.short, g.rate, g.lead_min, g.lead_handover_min ?? 0, g.end_after_last ?? null, g.split_min ?? null, g.demand_day, g.demand_eve, g.demand_eve_peak, g.color || '#666', g.sort ?? 99); for (const s of all('SELECT id FROM shifts')) run('INSERT OR IGNORE INTO demand VALUES(?,?,0)', s.id, Number(r.lastInsertRowid)); } }
        if (body.checklist) { run('DELETE FROM checklist'); body.checklist.forEach((c, i) => run('INSERT INTO checklist(gewerk_id,text,phase,sort) VALUES(?,?,?,?)', c.gewerk_id, c.text, c.phase || 'start', i)); }
        log(me.id, 'settings', Object.keys(body).join(',')); broadcast({ type: 'settings' }); return json(res, 200, { ok: true });
      }
      if (p === '/api/log') { if (!admin) return json(res, 403, {}); return json(res, 200, all('SELECT l.*,p.name FROM log l LEFT JOIN people p ON p.id=l.person_id ORDER BY l.id DESC LIMIT 300')); }
      if (p === '/api/backup' && need(admin)) { res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="bijoubijou-backup.sqlite"' }); db.exec('PRAGMA wal_checkpoint(FULL)'); return fs.createReadStream(path.join(DATA_DIR, 'huettenplan.sqlite')).pipe(res); }
      return json(res, 404, { error: 'unbekannt' });
    }

    // --- static ---
    let f = p === '/' ? '/index.html' : p;
    f = path.join(__dirname, 'public', path.normalize(f).replace(/^(\.\.[/\\])+/, ''));
    if (!f.startsWith(path.join(__dirname, 'public'))) { res.writeHead(403); return res.end(); }
    if (!fs.existsSync(f)) { f = path.join(__dirname, 'public', 'index.html'); }
    res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-cache' });
    fs.createReadStream(f).pipe(res);
  } catch (e) {
    console.error(e); json(res, 500, { error: String(e.message || e) });
  }
});

// ---------- Automatisches Backup ----------
// Alle BACKUP_HOURS Stunden (Standard 4) eine vollständige Kopie nach data/backups/ (oder BACKUP_DIR), ältere als BACKUP_KEEP_DAYS (Standard 30) werden gelöscht.
// Geprüft wird alle 10 min anhand der neuesten Datei: so klappt es auch nach Neustart oder Ruhezustand. BACKUP_HOURS=0 schaltet es ab.
const BACKUP_DIR = process.env.BACKUP_DIR || path.join(DATA_DIR, 'backups');
const BACKUP_HOURS = Number(process.env.BACKUP_HOURS ?? 4), BACKUP_KEEP_DAYS = Number(process.env.BACKUP_KEEP_DAYS || 30);
const BACKUP_RE = /^bijoubijou-\d{4}-\d\d-\d\d_\d\d-\d\d\.sqlite$/;
function autoBackup() {
  try {
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    const files = fs.readdirSync(BACKUP_DIR).filter(f => BACKUP_RE.test(f)).map(f => ({ f, t: fs.statSync(path.join(BACKUP_DIR, f)).mtimeMs }));
    const newest = Math.max(0, ...files.map(x => x.t));
    if (Date.now() - newest < BACKUP_HOURS * 3600000 - 60000) return;
    const d = new Date(), z = (n) => String(n).padStart(2, '0');
    const file = path.join(BACKUP_DIR, `bijoubijou-${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}_${z(d.getHours())}-${z(d.getMinutes())}.sqlite`);
    if (!fs.existsSync(file)) db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
    for (const x of files) if (Date.now() - x.t > BACKUP_KEEP_DAYS * 86400000) fs.unlinkSync(path.join(BACKUP_DIR, x.f));
    console.log(`Backup gespeichert: ${file}`);
  } catch (e) { console.error('Backup fehlgeschlagen:', e.message); }
}
if (BACKUP_HOURS > 0) { setTimeout(autoBackup, 5000).unref(); setInterval(autoBackup, 10 * 60000).unref(); }

// Nach einem Neustart kann der alte Prozess den Port noch kurz belegen: ein paar Sekunden erneut versuchen
let listenTries = 0;
server.on('error', (e) => { if (e.code === 'EADDRINUSE' && process.env.BB_CHILD && ++listenTries < 20) return setTimeout(() => server.listen(PORT), 500); throw e; });
server.listen(PORT, () => console.log(`bijoubijou läuft auf http://localhost:${PORT}  (Admin-PIN beim ersten Start: 1234)`));
