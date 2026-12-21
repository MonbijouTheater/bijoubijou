// Tests für „Schichtplan aus der Google-Tabelle“ (Einstellungen → Team und Dienstplan einlesen).
// Start: node --test   – eigener Server mit leerer Test-Datenbank; GitHub wird durch einen kleinen lokalen Server ersetzt.
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const net = require('node:net');
const zlib = require('node:zlib');

const ROOT = path.join(__dirname, '..');
let base, proc, dataDir, feed, admin;
const files = {}; // was der Ersatz-GitHub ausliefert: Dateiname → Buffer

const freePort = () => new Promise(ok => { const s = net.createServer().listen(0, () => { const p = s.address().port; s.close(() => ok(p)); }); });
async function call(cookie, method, url, body) {
  const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text(); let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: r.status, body: json };
}
async function login(pin) {
  const r = await fetch(base + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.8.8.8' }, body: JSON.stringify({ pin }) });
  assert.equal(r.status, 200); return r.headers.get('set-cookie').split(';')[0];
}

// Kleinste Excel-Datei (ungepackte Zip) mit einem Blatt „Schichtplan“: Texte inline, Datum als Seriennummer
function zip(entries) {
  const parts = [], dir = []; let off = 0;
  for (const [name, text] of Object.entries(entries)) {
    const data = Buffer.from(text), nm = Buffer.from(name), crc = zlib.crc32(data);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt32LE(crc, 14); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(nm.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt32LE(crc, 16); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(nm.length, 28); c.writeUInt32LE(off, 42);
    parts.push(h, nm, data); dir.push(c, nm); off += 30 + nm.length + data.length;
  }
  const cd = Buffer.concat(dir), e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(dir.length / 2, 8); e.writeUInt16LE(dir.length / 2, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cd, e]);
}
const serial = (d) => (Date.parse(d + 'T00:00:00Z') - Date.UTC(1899, 11, 30)) / 864e5;
function xlsx(rows) {
  const cell = (ref, v) => typeof v === 'number' ? `<c r="${ref}"><v>${v}</v></c>` : `<c r="${ref}" t="inlineStr"><is><t>${v}</t></is></c>`;
  const sheet = rows.map((r, i) => `<row r="${i + 1}">${r.map((v, j) => v == null ? '' : cell(String.fromCharCode(65 + j) + (i + 1), v)).join('')}</row>`).join('');
  return zip({
    'xl/workbook.xml': '<workbook xmlns:r="r"><sheets><sheet name="Schichtplan" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml': `<worksheet><sheetData>${sheet}</sheetData></worksheet>`,
  });
}
const TAG = '2027-03-10';
const plan = (adl) => xlsx([['Datum', 'ADL', 'Team', 'Kasse', 'Team'], [serial(TAG), '16:00-22:00', adl, '16:45-21:00', '?']]);
const publish = (buf, stand) => { files['schichtplan.xlsx'] = buf; files['stand.json'] = Buffer.from(JSON.stringify({ stand, zeilen: 1 })); };

before(async () => {
  feed = http.createServer((req, res) => {
    const name = decodeURIComponent(new URL(req.url, 'http://x').pathname.slice(1));
    if (req.headers.authorization !== 'Bearer test-token') { res.writeHead(401); return res.end(); }
    if (!files[name]) { res.writeHead(404); return res.end(); }
    res.writeHead(200); res.end(files[name]);
  }).listen(0);
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bb-gs-test-'));
  const port = await freePort(); base = `http://127.0.0.1:${port}`;
  const env = { ...process.env, PORT: String(port), DATA_DIR: dataDir, BB_TEST: '1', BB_RESTART: '', GITHUB_TOKEN: 'test-token', BB_SCHICHTPLAN_URL: `http://127.0.0.1:${feed.address().port}/` };
  proc = spawn(process.execPath, ['server.js'], { cwd: ROOT, env, stdio: ['ignore', 'ignore', 'pipe'] });
  let err = ''; proc.stderr.on('data', d => { err += d; });
  for (let i = 0; i < 50; i++) { try { await fetch(base + '/api/me'); break; } catch { await new Promise(r => setTimeout(r, 100)); } if (i === 49) throw new Error('Server startet nicht: ' + err); }
  admin = await login('1234');
});
after(() => { proc?.kill(); feed?.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

const shiftsOn = async (d) => (await call(admin, 'GET', `/api/shifts?from=${d}&to=${d}`)).body.shifts;

test('Ohne Datei auf GitHub: verständlicher Fehler, steht im Protokoll', async () => {
  const r = await call(admin, 'POST', '/api/import/google', { apply: false });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /schichtplan\.xlsx.*nicht gefunden/);
  const log = (await call(admin, 'GET', '/api/log')).body;
  assert.ok(log.some(l => l.action === 'schichtplan.google.fehler'));
});

test('Prüfen ändert nichts, Übernehmen legt Schicht und Einteilung an', async () => {
  publish(plan('Lena Google'), '2026-12-21T21:37+01:00');
  const before = (await shiftsOn(TAG)).length;
  const pre = await call(admin, 'POST', '/api/import/google', { apply: false });
  assert.equal(pre.status, 200, JSON.stringify(pre.body));
  assert.equal(pre.body.shifts, 1);
  assert.deepEqual(pre.body.people.created, ['Lena Google']);
  assert.equal(pre.body.stand.stand, '2026-12-21T21:37+01:00');
  assert.equal((await shiftsOn(TAG)).length, before, 'Vorschau darf nichts ändern');

  const ok = await call(admin, 'POST', '/api/import/google', { apply: true, stand: pre.body.stand.stand });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  const day = await shiftsOn(TAG);
  assert.equal(day.length, 1);
  const asg = day[0].gewerke.flatMap(g => g.assignments);
  assert.equal(asg.length, 1);
  assert.equal(asg[0].arrive, '16:00');
  const log = (await call(admin, 'GET', '/api/log')).body;
  assert.ok(log.some(l => l.action === 'schichtplan.google' && /Stand 2026-12-21T21:37/.test(l.detail)));
});

test('Die Tabelle gilt: anderer Name ersetzt die bisherige Einteilung', async () => {
  publish(plan('Mo Google'), '2026-12-21T22:37+01:00');
  const r = await call(admin, 'POST', '/api/import/google', { apply: true, stand: '2026-12-21T22:37+01:00' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.changes.weg.length, 1);
  assert.equal(r.body.changes.neu.length, 1);
  const asg = (await shiftsOn(TAG))[0].gewerke.flatMap(g => g.assignments);
  assert.equal(asg.length, 1);
});

test('Tabelle seit der Vorschau geändert: erst neu prüfen', async () => {
  publish(plan('Mo Google'), '2026-12-21T23:37+01:00');
  const r = await call(admin, 'POST', '/api/import/google', { apply: true, stand: '2026-12-21T22:37+01:00' });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /seit der Vorschau geändert/);
});

test('Nur Admins dürfen den Schichtplan holen', async () => {
  const p = await call(admin, 'POST', '/api/people', { name: 'Kai Test', pin: '3333', gewerke: [] });
  assert.equal(p.status, 200);
  const kai = await login('3333');
  const r = await call(kai, 'POST', '/api/import/google', { apply: false });
  assert.equal(r.status, 403);
});
