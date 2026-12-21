// Automatische Tests über die Schnittstelle (Stufe 1: Abrechnung, Stufe 2: Rechte).
// Start: node --test   – startet einen eigenen Server mit leerer Test-Datenbank in einem Temp-Ordner.
// Die echte Datenbank in data/ wird nie angefasst.
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');

const ROOT = path.join(__dirname, '..');
let base, proc, dataDir, admin, anna, ben;
const ids = {}; // Gewerke-IDs nach Kürzel

const freePort = () => new Promise(ok => { const s = net.createServer().listen(0, () => { const p = s.address().port; s.close(() => ok(p)); }); });

async function call(cookie, method, url, body, headers = {}) {
  const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text(); let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: r.status, body: json, text };
}
async function login(pin, ip = '10.9.9.9') {
  const r = await fetch(base + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify({ pin }) });
  assert.equal(r.status, 200, `Login mit PIN ${pin}`);
  return r.headers.get('set-cookie').split(';')[0];
}
// Uhr des Servers stellen (Berliner Zeit, Winter = +01:00)
const setClock = (date, hm) => call(null, 'POST', '/__test/clock', { now: date ? `${date}T${hm}:00+01:00` : null });
const toMin = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const toT = (m) => { m = ((m % 1440) + 1440) % 1440; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };

async function newShift(date, kind = 'abend', start = '18:00', end = '22:00') {
  const r = await call(admin, 'POST', '/api/shifts', { date, kind, start, end });
  assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body.id;
}
async function assign(shiftId, gewerk, personId) {
  const r = await call(admin, 'POST', '/api/assign', { shift_id: shiftId, gewerk_id: ids[gewerk], person_id: personId });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const sh = await call(admin, 'GET', `/api/shifts?from=2026-01-01&to=2031-12-31`);
  const s = sh.body.shifts.find(x => x.id === shiftId);
  return s.gewerke.flatMap(g => g.assignments).find(a => a.person_id === personId && a.gewerk_id === ids[gewerk]);
}
const hours = async (cookie, month, personId) => (await call(cookie, 'GET', `/api/hours?month=${month}`)).body.find(r => r.id === personId);
const ci = (cookie, id, action) => call(cookie, 'PUT', `/api/assign/${id}`, { action });

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bb-test-'));
  const port = await freePort(); base = `http://127.0.0.1:${port}`;
  proc = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(port), DATA_DIR: dataDir, BB_TEST: '1', BB_RESTART: '' }, stdio: ['ignore', 'ignore', process.env.BB_TEST_LOG ? 'inherit' : 'pipe'] });
  let err = ''; proc.stderr?.on('data', d => { err += d; });
  for (let i = 0; i < 50; i++) { try { await fetch(base + '/api/me'); break; } catch { await new Promise(r => setTimeout(r, 100)); } if (i === 49) throw new Error('Server startet nicht: ' + err); }
  admin = await login('1234');
  const boot = await call(admin, 'GET', '/api/bootstrap');
  for (const g of boot.body.gewerke) ids[g.short] = g.id;
  const mk = async (name, pin, gw, extra = {}) => (await call(admin, 'POST', '/api/people', { name, pin, gewerke: gw.map(x => ids[x]), phone: '0170 ' + pin, email: `${pin}@test.de`, ...extra })).body.id;
  ids.anna = await mk('Anna Test', '1111', ['K'], { budget_month: 100 });
  ids.ben = await mk('Ben Test', '2222', ['E']);
  anna = await login('1111'); ben = await login('2222');
});
after(() => { proc?.kill(); fs.rmSync(dataDir, { recursive: true, force: true }); });

// ---------------- Stufe 1: Stunden & Abrechnung ----------------

test('Stunden: Kasse ohne Vorstellungen = 75 min Vorlauf bis Schichtende, Betrag = Stunden × 15 €', async () => {
  const sid = await newShift('2030-03-04');
  const a = await assign(sid, 'K', ids.anna);
  assert.equal(a.arrive_calc, '16:45'); assert.equal(a.end_calc, '22:00');
  const h = await hours(admin, '2030-03', ids.anna);
  const line = h.lines.find(l => l.date === '2030-03-04');
  assert.equal(line.hours, 5.3); // 5 h 15 min, auf 0,1 h gerundet
  assert.equal(line.pay, 79.5);
  assert.equal(line.source, 'plan');
});

test('Stunden: Ist-Zeiten über Mitternacht (22:00–01:30 = 3,5 h)', async () => {
  const sid = await newShift('2030-03-05');
  const a = await assign(sid, 'K', ids.anna);
  const r = await call(admin, 'PUT', `/api/assign/${a.id}`, { action: 'times', actual_start: '22:00', actual_end: '01:30', arrive: a.arrive });
  assert.equal(r.status, 200);
  const line = (await hours(admin, '2030-03', ids.anna)).lines.find(l => l.date === '2030-03-05');
  assert.equal(line.hours, 3.5); assert.equal(line.source, 'manuell');
});

test('Check-in: zu früh abgelehnt, früh im Fenster zählt ab Kommzeit, Feierabend speichert echte Zeit', async () => {
  const sid = await newShift('2030-03-06');
  const a = await assign(sid, 'K', ids.anna); const k = toMin(a.arrive_calc);
  await setClock('2030-03-06', toT(k - 31));
  let r = await ci(anna, a.id, 'checkin');
  assert.equal(r.status, 400); assert.match(r.body.error, /Einchecken geht ab 16:15/);
  await setClock('2030-03-06', toT(k - 20));
  r = await ci(anna, a.id, 'checkin'); assert.equal(r.status, 200);
  r = await ci(anna, a.id, 'checkin'); assert.equal(r.status, 400, 'doppelt einchecken');
  await setClock('2030-03-06', '21:30');
  r = await ci(anna, a.id, 'checkout'); assert.equal(r.status, 200);
  r = await ci(anna, a.id, 'checkout'); assert.equal(r.status, 400, 'doppelt auschecken');
  const line = (await hours(admin, '2030-03', ids.anna)).lines.find(l => l.date === '2030-03-06');
  assert.equal(line.start, a.arrive_calc); assert.equal(line.end, '21:30');
  assert.equal(line.hours, 4.8); assert.equal(line.source, 'checkin');
  assert.ok(line.flags.some(f => /Ende 21:30 statt 22:00/.test(f)), 'Abweichung > 15 min markiert');
  await setClock(null);
});

test('Check-in: zu spät zählt echte Zeit und wird markiert', async () => {
  const sid = await newShift('2030-03-07');
  const a = await assign(sid, 'K', ids.anna);
  await setClock('2030-03-07', '17:20');
  assert.equal((await ci(anna, a.id, 'checkin')).status, 200);
  await setClock('2030-03-08', '10:00'); // Tag danach, Feierabend vergessen
  const line = (await hours(admin, '2030-03', ids.anna)).lines.find(l => l.date === '2030-03-07');
  assert.equal(line.start, '17:20'); assert.equal(line.end, '22:00', 'vergessenes Auschecken: Planende zählt');
  assert.ok(line.flags.some(f => /gekommen 17:20/.test(f)));
  assert.ok(line.flags.some(f => /nicht ausgecheckt/.test(f)));
  const r = await ci(anna, a.id, 'checkout');
  assert.equal(r.status, 400, 'am Folgetag nach 6 Uhr kein Auschecken mehr – Planende zählt');
  await setClock(null);
});

test('Check-in: Auschecken nach Mitternacht', async () => {
  const sid = await newShift('2030-03-09', 'abend', '20:00', '23:30');
  const a = await assign(sid, 'K', ids.anna);
  await setClock('2030-03-09', a.arrive_calc);
  assert.equal((await ci(anna, a.id, 'checkin')).status, 200);
  await setClock('2030-03-10', '00:30');
  assert.equal((await ci(anna, a.id, 'checkout')).status, 200);
  const line = (await hours(admin, '2030-03', ids.anna)).lines.find(l => l.date === '2030-03-09');
  assert.equal(line.end, '00:30'); assert.equal(line.hours, Math.round((24 * 60 + 30 - toMin(a.arrive_calc)) / 6) / 10);
  await setClock(null);
});

test('Check-in: nicht am falschen Tag, nicht für andere, Feierabend nur nach Check-in, danach keine eigenen Zeiten mehr', async () => {
  const sid = await newShift('2030-03-11');
  const a = await assign(sid, 'K', ids.anna);
  await setClock('2030-03-10', '17:00');
  assert.equal((await ci(anna, a.id, 'checkin')).status, 400, 'Vortag');
  await setClock('2030-03-11', '17:00');
  assert.equal((await ci(anna, a.id, 'checkout')).status, 400, 'Feierabend ohne Check-in');
  assert.equal((await ci(ben, a.id, 'checkin')).status, 403, 'fremde Schicht');
  assert.equal((await ci(admin, a.id, 'checkin')).status, 403, 'auch Admin checkt nicht für andere ein');
  assert.equal((await ci(anna, a.id, 'checkin')).status, 200);
  const r = await call(anna, 'PUT', `/api/assign/${a.id}`, { action: 'times', actual_start: '15:00' });
  assert.equal(r.status, 400, 'nach Check-in ändert nur die Produktion');
  assert.equal((await call(admin, 'PUT', `/api/assign/${a.id}`, { action: 'times', actual_start: '17:00', actual_end: '22:00' })).status, 200);
  await setClock(null);
});

test('Monatssperre: Zeiten, Check-in und Löschen gesperrt, Entsperren geht', async () => {
  const sid = await newShift('2030-04-02');
  const a = await assign(sid, 'K', ids.anna);
  assert.equal((await call(anna, 'PUT', '/api/hours/lock', { month: '2030-04', locked: true })).status, 403, 'nur Admin');
  assert.equal((await call(admin, 'PUT', '/api/hours/lock', { month: '2030-04', locked: true })).status, 200);
  assert.equal((await hours(admin, '2030-04', ids.anna)).locked, true);
  await setClock('2030-04-02', a.arrive_calc);
  assert.equal((await ci(anna, a.id, 'checkin')).status, 400);
  assert.equal((await call(admin, 'PUT', `/api/assign/${a.id}`, { action: 'times', actual_start: '17:00' })).status, 400);
  assert.equal((await call(admin, 'DELETE', `/api/assign/${a.id}`)).status, 400);
  assert.equal((await call(admin, 'PUT', '/api/hours/lock', { month: '2030-04', locked: false })).status, 200);
  assert.equal((await ci(anna, a.id, 'checkin')).status, 200);
  await setClock(null);
});

test('Monatssperre: Einteilen, Tausch, Schicht ändern/löschen, neue Schicht und Plätze sind gesperrt', async () => {
  const sid = await newShift('2030-05-02'), sid2 = await newShift('2030-05-03');
  const a = await assign(sid, 'K', ids.anna);
  assert.equal((await call(anna, 'PUT', `/api/assign/${a.id}`, { action: 'release' })).status, 200, 'Tausch vor der Sperre angeboten');
  await call(admin, 'PUT', '/api/hours/lock', { month: '2030-05', locked: true });
  const blocked = [
    [admin, 'POST', '/api/assign', { shift_id: sid2, gewerk_id: ids.K, person_id: ids.anna }, 'Admin teilt ein'],
    [ben, 'POST', '/api/assign', { shift_id: sid, gewerk_id: ids.K, take_id: a.id }, 'Ben übernimmt Tausch'],
    [admin, 'PUT', `/api/shifts/${sid}`, { start: '17:00', end: '23:00' }, 'Schichtzeiten ändern'],
    [admin, 'DELETE', `/api/shifts/${sid}`, null, 'Schicht löschen'],
    [admin, 'POST', '/api/shifts', { date: '2030-05-20' }, 'neue Schicht'],
    [admin, 'POST', `/api/shifts/${sid}/slots`, { gewerk_id: ids.K, delta: -1 }, 'Platz entfernen'],
    [anna, 'PUT', `/api/assign/${a.id}`, { action: 'withdraw' }, null], // Angebot zurückziehen ändert keine Stunden → erlaubt
  ];
  for (const [who, m, u, b, label] of blocked) {
    const r = await call(who, m, u, b);
    if (label) { assert.equal(r.status, 400, label); assert.match(r.body.error, /gesperrt/, label); } else assert.equal(r.status, 200);
  }
  const ap = await call(admin, 'POST', '/api/plan/apply', { proposals: [{ shift_id: sid2, gewerk_id: ids.K, person_id: ids.anna }] });
  assert.deepEqual(ap.body, { ok: 0, skipped: 1 }, 'Planer überspringt gesperrten Monat');
  assert.equal((await hours(admin, '2030-05', ids.anna)).lines.length, 1);
  await call(admin, 'PUT', '/api/hours/lock', { month: '2030-05', locked: false });
  assert.equal((await call(admin, 'POST', '/api/assign', { shift_id: sid2, gewerk_id: ids.K, person_id: ids.anna })).status, 200, 'nach Entsperren wieder möglich');
});

test('Monatssperre: Stunden und Satz sind festgeschrieben – spätere Änderung des Stundensatzes wirkt nicht rückwirkend', async () => {
  await assign(await newShift('2030-08-05'), 'K', ids.anna);
  const before = (await hours(admin, '2030-08', ids.anna)).pay;
  await call(admin, 'PUT', '/api/hours/lock', { month: '2030-08', locked: true });
  const gws = (await call(admin, 'GET', '/api/bootstrap')).body.gewerke;
  const setRate = (rate) => call(admin, 'PUT', '/api/settings', { gewerke: gws.map(g => g.short === 'K' ? { ...g, rate } : g) });
  assert.equal((await setRate(20)).status, 200);
  assert.equal((await hours(admin, '2030-08', ids.anna)).pay, before, 'gesperrter Monat behält 15 €');
  await call(admin, 'PUT', '/api/hours/lock', { month: '2030-08', locked: false });
  assert.equal((await hours(admin, '2030-08', ids.anna)).pay, Math.round(before / 15 * 20 * 100) / 100, 'nach Entsperren gilt der neue Satz');
  await setRate(15);
});

test('Check-in ab: „ohne Check-in“ erst ab dem eingestellten Tag, nur Admin darf ihn ändern', async () => {
  await assign(await newShift('2030-09-01'), 'K', ids.anna);
  await assign(await newShift('2030-09-03'), 'K', ids.anna);
  assert.equal((await call(anna, 'PUT', '/api/settings', { checkin_since: '2030-09-02' })).status, 403);
  assert.equal((await call(admin, 'PUT', '/api/settings', { checkin_since: 'morgen' })).status, 400);
  assert.equal((await call(admin, 'PUT', '/api/settings', { checkin_since: '2030-09-02' })).status, 200);
  assert.equal((await call(admin, 'GET', '/api/bootstrap')).body.checkin_since, '2030-09-02');
  await setClock('2030-09-10', '12:00');
  const lines = (await hours(admin, '2030-09', ids.anna)).lines;
  assert.deepEqual(lines.find(l => l.date === '2030-09-01').flags, [], 'vor dem Start keine Markierung');
  assert.ok(lines.find(l => l.date === '2030-09-03').flags.includes('ohne Check-in'));
  await setClock(null);
});

test('Warnungen: Minijob-Grenze (603 €) und mehr als 10 h am Tag', async () => {
  const days = ['01', '02', '03', '04', '05', '06', '07', '08'];
  for (const d of days) await assign(await newShift(`2030-06-${d}`), 'K', ids.anna); // 8 × 5,3 h × 15 € = 636 €
  await assign(await newShift('2030-06-01', 'tag', '08:00', '14:00'), 'K', ids.anna); // zusätzlich Tagschicht → > 10 h
  const h = await hours(admin, '2030-06', ids.anna);
  assert.ok(h.warnings.some(w => /Minijob-Grenze 603/.test(w)), h.warnings.join(' | '));
  assert.ok(h.warnings.some(w => /2030-06-01: .* h am Tag/.test(w)), h.warnings.join(' | '));
  assert.ok(!h.warnings.some(w => /Monatsbudget/.test(w)), 'Budget 100 h nicht überschritten');
});

test('Warnungen: 2027 gilt die Minijob-Grenze 633 €', async () => {
  for (const d of ['04', '05', '06', '07', '08', '11', '12', '13']) await assign(await newShift(`2027-01-${d}`), 'K', ids.anna); // 636 €
  const h = await hours(admin, '2027-01', ids.anna);
  assert.ok(h.warnings.some(w => /Minijob-Grenze 633/.test(w)), h.warnings.join(' | '));
});

test('CSV: Kopfzeile, Komma als Dezimalzeichen, Erfassung, nur Admin', async () => {
  assert.equal((await call(anna, 'GET', '/api/hours.csv?month=2030-03')).status, 403);
  const r = await call(admin, 'GET', '/api/hours.csv?month=2030-03');
  assert.equal(r.status, 200);
  const rows = r.text.replace(/^﻿/, '').trim().split('\n');
  assert.equal(rows[0], 'Name;Beschäftigung;Datum;Schicht;Gewerk;Beginn;Ende;Stunden;Satz;Betrag;Sonn/Feiertag;Erfassung;Hinweis');
  const row = rows.find(x => x.includes('2030-03-04')).split(';');
  assert.equal(row[0], 'Anna Test'); assert.equal(row[7], '5,3'); assert.equal(row[9], '79,5'); assert.equal(row[11], 'Plan');
  assert.ok(rows.some(x => x.includes('2030-03-06') && x.includes(';Check-in;')));
});

// ---------------- Stufe 2: Rechte & Datenschutz ----------------

test('Ohne Anmeldung: 401', async () => {
  for (const u of ['/api/bootstrap', '/api/shifts', '/api/hours', '/api/log']) assert.equal((await call(null, 'GET', u)).status, 401, u);
});

test('Mitarbeiterin: keine Admin-Funktionen', async () => {
  const checks = [['GET', '/api/log'], ['GET', '/api/backup'], ['PUT', '/api/settings', { rules: { max_day_h: 99 } }], ['POST', '/api/people', { name: 'X' }],
    ['POST', '/api/shifts', { date: '2030-07-01' }], ['POST', '/api/performances/import', { dry: true }], ['POST', '/api/update'], ['POST', '/api/plan/apply', { proposals: [] }]];
  for (const [m, u, b] of checks) assert.equal((await call(anna, m, u, b)).status, 403, `${m} ${u}`);
});

test('Mitarbeiterin: fremde Schichten nicht ändern, nur eigene Stunden sehen', async () => {
  const sid = await newShift('2030-07-02');
  const a = await assign(sid, 'K', ids.anna);
  assert.equal((await call(ben, 'DELETE', `/api/assign/${a.id}`)).status, 403);
  assert.equal((await call(ben, 'PUT', `/api/assign/${a.id}`, { action: 'times', actual_start: '10:00' })).status, 403);
  const r = await call(ben, 'POST', '/api/assign', { shift_id: sid, gewerk_id: ids.K, person_id: ids.anna });
  assert.equal(r.status, 403, 'Ben darf nicht Kasse (nicht sein Gewerk) und nicht für andere');
  const h = await call(ben, 'GET', '/api/hours?month=2030-07');
  assert.deepEqual(h.body.map(x => x.id), [ids.ben]);
  const p = await call(ben, 'GET', `/api/people/${ids.anna}`); assert.equal(p.status, 403);
});

test('Datenschutz: E-Mail anderer nur für Admin, PIN und Token nie in der Personenliste', async () => {
  const asBen = (await call(ben, 'GET', '/api/bootstrap')).body;
  const a = asBen.people.find(p => p.id === ids.anna);
  assert.equal(a.email, ''); assert.equal(a.pin, undefined); assert.equal(a.token, undefined);
  assert.equal(asBen.people.find(p => p.id === ids.ben).email, '2222@test.de');
  assert.equal((await call(admin, 'GET', '/api/bootstrap')).body.people.find(p => p.id === ids.anna).email, '1111@test.de');
  assert.equal(asBen.me.pin, undefined);
});

test('Login-Sperre: nach 5 falschen PINs 15 min Pause (nur für diese Adresse)', async () => {
  const ip = '10.66.66.66', bad = () => fetch(base + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify({ pin: '0000' }) });
  for (let i = 0; i < 5; i++) assert.equal((await bad()).status, 401);
  assert.equal((await bad()).status, 429);
  const ok = await fetch(base + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify({ pin: '1111' }) });
  assert.equal(ok.status, 429, 'auch die richtige PIN wird während der Sperre abgelehnt');
  await login('1111', '10.77.77.77'); // andere Adresse geht weiter
});

// ---------------- Schichtmuster: Gastspiel nachträglich ----------------

test('Gastspiel nachträglich: leerer BA-Platz fällt weg, auch wenn schon jemand eingeteilt ist; eingeteilte BA behält ihre Stunden', async () => {
  const cora = (await call(admin, 'POST', '/api/people', { name: 'Cora Test', pin: '3333', gewerke: [ids.BA] })).body.id;
  const perf = (date, title, audience) => call(admin, 'POST', '/api/performances', { date, time: '19:30', title, audience });
  const shiftOn = async (date) => (await call(admin, 'GET', `/api/shifts?from=${date}&to=${date}`)).body.shifts.find(s => s.date === date);
  const ba = (s) => s.gewerke.find(g => g.gewerk.short === 'BA');
  const toGast = async (date) => {
    const old = (await call(admin, 'GET', '/api/performances')).body.find(p => p.date === date);
    assert.equal((await call(admin, 'DELETE', `/api/performances/${old.id}`)).status, 200);
    assert.equal((await perf(date, 'Theatersport', 'Wilhelmhütte · Gastspiel')).status, 200);
    return shiftOn(date);
  };
  // A: nur Kasse eingeteilt → BA-Platz fällt weg, Kasse bleibt
  await perf('2030-04-08', 'Rotkäppchen', 'Wilhelmhütte · Erwachsene');
  let s = await shiftOn('2030-04-08');
  assert.equal(ba(s).demand, 1);
  await assign(s.id, 'K', ids.anna);
  s = await toGast('2030-04-08');
  assert.equal(ba(s).demand, 0, 'kein offener BA-Platz beim Gastspiel');
  assert.equal(s.gewerke.find(g => g.gewerk.short === 'K').filled, 1);
  // B: BA schon eingeteilt → Platz bleibt mit ihr besetzt, Stunden = Schichtzeit statt 0
  await perf('2030-04-09', 'Rotkäppchen', 'Wilhelmhütte · Erwachsene');
  s = await shiftOn('2030-04-09');
  await assign(s.id, 'BA', cora);
  s = await toGast('2030-04-09');
  assert.equal(ba(s).demand, 1); assert.equal(ba(s).missing, 0);
  const a = ba(s).assignments[0];
  assert.deepEqual([a.arrive_calc, a.end_calc], [s.start, s.end]);
  assert.ok(a.hours > 0);
});
