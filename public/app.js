/* bijoubijou – Frontend (vanilla JS) */
'use strict';
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const api = async (path, opt = {}) => {
  const r = await fetch('/api' + path, { headers: { 'content-type': 'application/json' }, ...opt, body: opt.body ? JSON.stringify(opt.body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j;
};
const toast = (t, bad) => { const d = document.createElement('div'); d.className = 'toast' + (bad ? ' bad' : ''); d.textContent = t; document.body.appendChild(d); setTimeout(() => d.remove(), bad ? 5000 : 2500); };
const WD = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
const MON = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const fmtD = (d) => { const x = new Date(d + 'T12:00:00'); return `${WD[x.getDay()]} ${x.getDate()}.${x.getMonth() + 1}.`; };
const fmtTs = (ts) => { const x = new Date(ts); return `${x.getDate()}.${x.getMonth() + 1}. ${String(x.getHours()).padStart(2, '0')}:${String(x.getMinutes()).padStart(2, '0')}`; };
const today = () => { const x = new Date(); return x.toISOString().slice(0, 10); };
const kindName = (k) => k === 'tag' ? 'Tagschicht' : k === 'mitte' ? 'Zwischenschicht' : 'Abendschicht';

const S = { me: null, people: [], gewerke: [], season: null, rules: null, checklist: [], shifts: [], availability: [], view: 'plan', month: null, drawer: null, chat: 'allgemein', hoursMonth: null, filterGw: '' };
const app = $('#app');
const gw = (id) => S.gewerke.find(g => g.id === id) || { name: '?', color: '#888', short: '?' };
const person = (id) => S.people.find(p => p.id === id);
const isAdmin = () => S.me?.role === 'admin';
const myGw = () => S.me?.gewerke || [];
// Tausch: gleiches Gewerk oder Kasse ↔ Einlass (wie im Server)
const SWAP_GROUPS = [['K', 'E']];
const canTake = (gid) => myGw().includes(gid) || SWAP_GROUPS.some(grp => grp.includes(gw(gid).short.toUpperCase()) && myGw().some(id => grp.includes(gw(id).short.toUpperCase())));

// ---------- Boot ----------
async function boot() {
  const me = await fetch('/api/me').then(r => r.json()).catch(() => null);
  if (!me) return renderLogin();
  const b = await api('/bootstrap');
  Object.assign(S, b);
  S.month = S.month || (today() >= S.season.start && today() <= S.season.end ? today().slice(0, 7) : S.season.start.slice(0, 7));
  S.hoursMonth = S.hoursMonth || S.month;
  await loadShifts();
  render();
  const es = new EventSource('/api/events');
  es.onmessage = async (e) => { const m = JSON.parse(e.data); if (m.type === 'shifts') { await loadShifts(); render(); } else if (m.type === 'people' || m.type === 'settings') { Object.assign(S, await api('/bootstrap')); await loadShifts(); render(); } else if (m.type === 'chat' && S.view === 'chat') renderView(); else if (m.type === 'reload') { es.close(); reloadWhenBack(); } };
}
// Nach einem Update startet der Server neu: warten, bis er wieder antwortet, dann Seite neu laden
async function reloadWhenBack() {
  if (reloadWhenBack.busy) return; reloadWhenBack.busy = true;
  toast('Neue Version wird geladen …');
  await new Promise(ok => setTimeout(ok, 1500));
  for (let i = 0; i < 40; i++) { try { if ((await fetch('/api/me', { cache: 'no-store' })).ok) return location.reload(); } catch { } await new Promise(ok => setTimeout(ok, 1000)); }
  toast('Server antwortet nicht – bitte „bijoubijou starten“ erneut doppelklicken.', true);
}
async function loadShifts() { const r = await api('/shifts'); S.shifts = r.shifts; S.availability = r.availability; S.budget = r.budget || {}; }
const budgetOf = (pid, date) => S.budget[`${pid}:${date.slice(0, 7)}`] || { level: 'ok', hours: 0 };

function renderLogin() {
  app.innerHTML = `<div class="login card"><h2>bijoubijou</h2><p class="mute">Märchenhütten im Monbijoupark – Schichtplan</p><input id="pin" inputmode="numeric" placeholder="PIN" autofocus><br><br><button class="primary" id="go">Anmelden</button><p class="mute" style="margin-top:20px">Deine PIN bekommst du von der Produktionsleitung.</p></div>`;
  const go = async () => { try { await api('/login', { method: 'POST', body: { pin: $('#pin').value } }); boot(); } catch (e) { toast(e.message, true); } };
  $('#pin').focus(); $('#go').onclick = go; $('#pin').onkeydown = e => { if (e.key === 'Enter') go(); };
}

// ---------- Layout ----------
const VIEWS = () => [['plan', 'Plan'], ['mine', 'Mein Plan'], ['open', 'Offen'], ['chat', 'Chat'], ['todos', 'Aufgaben'], ['hours', 'Stunden'], ['people', 'Leute'], ['spielplan', 'Spielplan'], ...(isAdmin() ? [['settings', 'Einstellungen'], ['log', 'Protokoll']] : [])];
function openCount() { let n = 0; for (const s of S.shifts) for (const g of s.gewerke) if (!myGw().length || myGw().includes(g.gewerk.id) || isAdmin()) n += g.missing + g.open; return n; }
// Variante A „Mac-Fenster“: Seitenleiste mit Gruppen (Computer), Tab-Leiste mit „Mehr“ (Handy)
const NAV_GROUPS = () => [['Planung', ['plan', 'open', 'spielplan']], ['Ich', ['mine', 'hours']], ['Team', ['chat', 'todos', 'people']], ...(isAdmin() ? [['Verwaltung', ['settings', 'log']]] : [])];
const NAV_ICON = { plan: '▦', open: '✦', spielplan: '♫', mine: '◉', hours: '◷', chat: '✉', todos: '☑', people: '☺', settings: '⚙', log: '≡' };
const TAB_MAIN = ['mine', 'open', 'plan', 'chat'];
function render() {
  const name = Object.fromEntries(VIEWS()), oc = openCount();
  const item = (k) => `<button data-v="${k}" class="${S.view === k ? 'active' : ''}"><span class="ic">${NAV_ICON[k]}</span><span class="lbl">${name[k]}</span>${k === 'open' && oc ? `<span class="badge">${oc}</span>` : ''}</button>`;
  const groups = NAV_GROUPS().map(([t, ks]) => `<h6>${t}</h6>${ks.map(item).join('')}`).join('');
  app.innerHTML = `<aside class="side"><div class="side-logo">bijoubijou</div><nav>${groups}</nav></aside>
  <div class="content"><header><h1>${name[S.view] || ''}</h1><span class="me">${esc(S.me.name)}${isAdmin() ? ' · Admin' : ''}</span><button class="small" id="logout">Abmelden</button></header>${S.me.weak_pin ? '<div class="pinwarn">⚠ Deine Admin-PIN ist noch <b>1234</b> und steht öffentlich im Code. Bitte unter <b>Mein Plan → Neue PIN</b> ändern, bevor andere die App nutzen.</div>' : ''}<main id="main"></main></div>
  <nav class="tabbar">${TAB_MAIN.map(item).join('')}<button data-more class="${TAB_MAIN.includes(S.view) ? '' : 'active'}"><span class="ic">•••</span><span class="lbl">Mehr</span></button></nav>
  ${S.more ? `<div class="more-bg" id="moreBg"></div><div class="more-sheet"><nav>${groups}</nav></div>` : ''}<div id="drawer"></div>`;
  app.querySelectorAll('[data-v]').forEach(b => b.onclick = () => { S.view = b.dataset.v; S.more = false; render(); window.scrollTo(0, 0); });
  app.querySelector('[data-more]').onclick = () => { S.more = !S.more; render(); };
  if ($('#moreBg')) $('#moreBg').onclick = () => { S.more = false; render(); };
  $('#logout').onclick = async () => { await api('/logout'); location.reload(); };
  renderView(); renderDrawer();
}
async function renderView() {
  const m = $('#main'); if (!m) return;
  const fn = { plan: viewPlan, mine: viewMine, open: viewOpen, chat: viewChat, todos: viewTodos, hours: viewHours, people: viewPeople, spielplan: viewSpielplan, settings: viewSettings, log: viewLog }[S.view];
  await fn(m);
}

// ---------- Plan ----------
function monthDays(ym) { const [y, mo] = ym.split('-').map(Number); const n = new Date(y, mo, 0).getDate(); return Array.from({ length: n }, (_, i) => `${ym}-${String(i + 1).padStart(2, '0')}`); }
const isMineShift = (s) => s.gewerke.some(g => g.assignments.some(a => a.person_id === S.me.id && a.status !== 'frei'));
function shiftCard(s) {
  const lines = s.gewerke.filter(g => g.demand || g.assignments.length).map(g => {
    const names = g.assignments.filter(a => a.status !== 'frei').map(a => {
      const b = budgetOf(a.person_id, s.date); let n = esc(a.person_name.split(' ')[0]);
      if (b.level !== 'ok') n = `<u class="bud-${b.level}" title="${b.hours} h im Monat – ${b.level === 'bad' ? 'Budget/Minijob-Grenze überschritten' : 'über 85 % des Budgets'}">${n}${b.level === 'bad' ? ' ⚠' : ''}</u>`;
      return a.status === 'tausch' ? `<span class="pl-sw" title="zum Tausch angeboten – bleibt eingeteilt, bis jemand übernimmt">${n} ⇄</span>` : n;
    });
    const all = [...names, ...Array.from({ length: g.open }, () => '<span class="pl-free" title="freigegeben – wer übernimmt?">frei</span>'), ...Array.from({ length: g.missing }, () => '<span class="pl-off">offen</span>')];
    const rm = isAdmin() && g.demand ? `<button class="pl-rm" data-slot-rm="${g.gewerk.id}" title="Einen ${esc(g.gewerk.name)}-Platz entfernen">×</button>` : '';
    return `<div class="pl-ln"><span class="pl-g" style="color:${g.gewerk.color}" title="${esc(g.gewerk.name)}">${esc(g.gewerk.short)}</span><span class="pl-n">${all.join(', ') || '–'}${rm}</span></div>`;
  }).join('');
  const addSlot = isAdmin() ? `<select class="pl-add" data-slot-add="${s.id}" title="Arbeitsplatz hinzufügen"><option value="">+ Arbeitsplatz</option>${s.gewerke.map(g => `<option value="${g.gewerk.id}">${esc(g.gewerk.name)} (${g.demand} → ${g.demand + 1})</option>`).join('')}</select>` : '';
  const delShift = isAdmin() ? `<button class="pl-del" data-shift-del="${s.id}" title="Schicht löschen">✕</button>` : '';
  const perf = s.performances.length ? `${s.performances.length} Vorst. · ${s.performances[0].time}–${s.performances[s.performances.length - 1].time}` : 'ohne Vorstellung';
  const st = s.missing ? `<span class="pl-st bad">${s.missing} offen</span>` : '<span class="pl-st ok">✓</span>';
  return `<div class="shift ${s.status} ${isMineShift(s) ? 'mine' : ''} ${S.drawer === s.id ? 'sel' : ''}" data-s="${s.id}"><div class="pl-z"><span class="pl-k">${kindName(s.kind)}</span>${s.start}–${s.end}${s.peak ? ' ★' : ''}${st}</div><div class="pl-perf">${esc(perf)}${s.note ? ' · ' + esc(s.note) : ''}</div>${lines}${addSlot}${delShift}</div>`;
}
function emptyShift(date, kind, cls = '') {
  return isAdmin() ? `<div class="empty ${cls}"><button class="small pl-new" data-new-shift="${date}" data-kind="${kind}">+ ${kindName(kind)}</button></div>` : `<div class="empty ${cls}"></div>`;
}
function viewPlan(m) {
  const days = monthDays(S.month);
  const [y, mo] = S.month.split('-').map(Number);
  const prev = new Date(y, mo - 2, 1), next = new Date(y, mo, 1);
  const pm = `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, '0')}`, nm = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}`;
  const avail = {}; for (const a of S.availability) (avail[a.date] ||= []).push(a);
  const open = S.shifts.filter(s => s.date.startsWith(S.month)).reduce((n, s) => n + s.missing, 0);
  const flt = S.planFilter || 'all';
  m.innerHTML = `<div class="plan-controls"><button id="pm">‹</button><h2>${MON[mo - 1]} ${y}</h2><button id="nm">›</button>
    <span class="seg">${[['all', 'Alle'], ['open', 'Nur offen'], ['mine', 'Meine']].map(([k, n]) => `<button data-flt="${k}" class="${flt === k ? 'on' : ''}">${n}</button>`).join('')}</span>
    <span class="pill ${open ? 'bad' : 'ok'}">${open ? open + ' Plätze offen' : 'alles besetzt'}</span>${isAdmin() ? (() => { const over = S.people.filter(p => p.active && budgetOf(p.id, S.month + '-01').level === 'bad'); return over.length ? `<span class="pill bad" title="${esc(over.map(p => p.name).join(', '))}">⚠ ${over.length} über Budget</span>` : ''; })() : ''}
    ${isAdmin() ? `<button class="right small" id="addShift">+ Schicht</button><button class="small primary" id="planBtn" title="Offene Plätze nach Regeln verteilen (erst Vorschau)">Dienstplan vorschlagen</button><button class="small" id="regen" title="Schichten aus dem Spielplan nachziehen">Aus Spielplan aktualisieren</button><button class="small" onclick="window.print()">Drucken</button>` : ''}</div>
    ${isAdmin() && S.planner ? plannerCard() : ''}
    <div class="legend"><span><b class="pl-off">offen</b> = Platz unbesetzt</span><span><b class="pl-free">frei</b> = freigegeben</span><span><span class="pl-sw">Name ⇄</span> = Tausch angeboten</span><span>★ Spitzentag (höhere Besetzung)</span><span><i style="background:var(--accent);width:3px"></i>du bist eingeteilt</span><span><u class="bud-warn">Name</u> = über 85 % Budget</span><span><u class="bud-bad">Name ⚠</u> = Stunden/Minijob überschritten</span></div>
    <div class="card pl-tab" style="margin-top:10px"><div class="day pl-head"><span>Tag</span><span>Tagschicht</span><span>Abendschicht</span></div>${days.map(d => {
      const ss = S.shifts.filter(s => s.date === d); const tag = ss.find(s => s.kind === 'tag'), mid = ss.find(s => s.kind === 'mitte'), ab = ss.find(s => s.kind === 'abend');
      if (flt === 'open' && !ss.some(s => s.missing)) return '';
      if (flt === 'mine' && !ss.some(isMineShift)) return '';
      const hol = ['2026-12-24', '2026-12-25', '2026-12-26', '2026-12-31', '2027-01-01'].includes(d);
      const av = (avail[d] || []).filter(a => a.status === 'no').map(a => person(a.person_id)?.name.split(' ')[0]).filter(Boolean);
      if (!ss.length && (d < S.season.start || d > S.season.end)) return '';
      return `<div class="day ${d === today() ? 'today' : ''} ${mid ? 'day3' : ''}"><div class="dh">${fmtD(d)}${hol ? '<span class="hol">Feiertag</span>' : ''}<small>${ss.length ? '' : 'spielfrei'}${av.length ? `<span title="nicht verfügbar">⛔ ${esc(av.join(', '))}</span>` : ''}</small></div>
        ${tag ? shiftCard(tag) : emptyShift(d, 'tag', isAdmin() ? '' : 'hide-m')}${mid ? shiftCard(mid) : ''}${ab ? shiftCard(ab) : emptyShift(d, 'abend', isAdmin() ? '' : 'hide-m')}</div>`;
    }).join('') || '<div class="empty" style="padding:20px">Keine passenden Tage in diesem Monat.</div>'}</div>`;
  $('#pm').onclick = () => { S.month = pm; renderView(); }; $('#nm').onclick = () => { S.month = nm; renderView(); };
  m.querySelectorAll('[data-flt]').forEach(b => b.onclick = () => { S.planFilter = b.dataset.flt; renderView(); });
  m.querySelectorAll('.shift').forEach(el => el.onclick = () => openShift(Number(el.dataset.s)));
  if (isAdmin()) {
    const act = async (fn) => { try { await fn(); } catch (e) { toast(e.message, true); } };
    const stop = (el, fn) => { el.onclick = (e) => { e.stopPropagation(); fn(e); }; };
    m.querySelectorAll('[data-new-shift]').forEach(b => b.onclick = () => act(async () => { const kind = b.dataset.kind; const s = await api('/shifts', { method: 'POST', body: { date: b.dataset.newShift, kind, start: kind === 'tag' ? '09:30' : '17:00', end: kind === 'tag' ? '13:00' : '23:00' } }); await loadShifts(); openShift(s.id); renderView(); }));
    m.querySelectorAll('[data-shift-del]').forEach(b => stop(b, () => { const s = S.shifts.find(x => x.id === Number(b.dataset.shiftDel)); if (s && confirm(`${fmtD(s.date)} ${kindName(s.kind)} samt Einteilung löschen?`)) act(() => api('/shifts/' + s.id, { method: 'DELETE' })); }));
    m.querySelectorAll('[data-slot-rm]').forEach(b => stop(b, () => { const sid = Number(b.closest('.shift').dataset.s); const g = S.shifts.find(x => x.id === sid)?.gewerke.find(x => x.gewerk.id === Number(b.dataset.slotRm)); if (!g) return; if (!g.missing && g.assignments.length && !confirm(`Alle ${g.gewerk.name}-Plätze sind belegt – Platz inkl. Einteilung (${g.assignments[g.assignments.length - 1].person_name || 'frei'}) entfernen?`)) return; act(() => api(`/shifts/${sid}/slots`, { method: 'POST', body: { gewerk_id: g.gewerk.id, delta: -1 } })); }));
    m.querySelectorAll('[data-slot-add]').forEach(sel => { sel.onclick = (e) => e.stopPropagation(); sel.onchange = () => { const gid = Number(sel.value); sel.value = ''; if (gid) act(() => api(`/shifts/${sel.dataset.slotAdd}/slots`, { method: 'POST', body: { gewerk_id: gid, delta: 1 } })); }; });
    bindPlanner(m);
    $('#regen').onclick = async () => { const r = await api('/shifts/regenerate', { method: 'POST' }); toast(`${r.created} neue Schichten`); };
    $('#addShift').onclick = async () => { const date = prompt('Datum (JJJJ-MM-TT)', S.month + '-01'); if (!date) return; const kind = confirm('Abendschicht? (Abbrechen = Tagschicht)') ? 'abend' : 'tag'; const start = prompt('Beginn (HH:MM)', kind === 'tag' ? '09:30' : '17:00'); const end = prompt('Ende (HH:MM)', kind === 'tag' ? '13:00' : '23:00'); try { await api('/shifts', { method: 'POST', body: { date, kind, start, end } }); } catch (e) { toast(e.message, true); } };
  }
}

// ---------- Dienstplan-Planer (Vorschlag, dann übernehmen) ----------
function plannerCard() {
  const pl = S.planner, r = pl.res;
  const wk = (w) => { const x = new Date(w + 'T12:00:00'); return `${x.getDate()}.${x.getMonth() + 1}.`; };
  return `<div class="card pn-card"><div class="row"><h3 style="margin:0">Dienstplan vorschlagen</h3><button class="x small right" id="pnClose">✕</button></div>
    <p class="mute">Verteilt nur offene Plätze (bestehende Einteilungen, Leute mit „Schichten fix“ und Leitung bleiben unverändert) nach Qualifikation, Sperrtagen, Wochenstunden, 6-h-Schichten, einem freien Tag pro Woche und „24.12./31.12. nur einer“. Erst Vorschau, dann „Übernehmen“.</p>
    <div class="row"><div><label>Von</label><input id="pnFrom" type="date" value="${pl.from}"></div><div><label>Bis</label><input id="pnTo" type="date" value="${pl.to}"></div><button class="primary" id="pnGo" style="align-self:flex-end">Vorschlag berechnen</button></div>
    ${r ? `<div class="pn-sum"><b>${r.filled} von ${r.slots}</b> offenen Plätzen verteilt${r.unfilled.length ? `, <span class="over">${r.unfilled.length} bleiben offen</span>` : ' – alles besetzt'}. <button class="primary small" id="pnApply" ${r.filled ? '' : 'disabled'}>Übernehmen</button> <button class="small" id="pnDrop">Verwerfen</button></div>
    <table class="pn-t"><tr><th>Person</th><th>Soll h/W</th><th>neu h</th><th>gesamt h</th>${r.weeks.map(w => `<th title="Woche ab ${w}">${wk(w)}</th>`).join('')}</tr>${r.stats.map(s => `<tr class="${s.plannable ? '' : 'mute'}"><td>${esc(s.name)}${s.fixed ? ' <small>(fix)</small>' : ''}</td><td>${s.target >= 90 ? '–' : s.target}</td><td><b>${s.neu}</b></td><td>${s.total}</td>${s.weeks.map(w => `<td class="${s.target < 90 && w.hours > s.target * 1.25 + 2 ? 'over' : s.target < 90 && s.plannable && w.hours < s.target * 0.6 ? 'near' : ''}" title="${w.days} Tage">${w.hours || ''}</td>`).join('')}</tr>`).join('')}</table>
    ${r.unfilled.length ? `<h4>Bleiben offen</h4><table class="pn-t"><tr><th>Datum</th><th>Gewerk</th><th>Zeit</th><th>Warum</th></tr>${r.unfilled.map(u => `<tr><td>${fmtD(u.date)}</td><td>${esc(u.gewerk)}</td><td>${u.start}–${u.end}</td><td class="mute">${esc(u.grund)}</td></tr>`).join('')}</table>` : ''}` : ''}</div>`;
}
function bindPlanner(m) {
  $('#planBtn').onclick = () => { S.planner = S.planner ? null : { from: S.month + '-01', to: S.season.end, res: null }; renderView(); };
  if (!S.planner) return;
  const pl = S.planner, go = $('#pnGo');
  $('#pnClose').onclick = () => { S.planner = null; renderView(); };
  go.onclick = async () => { pl.from = $('#pnFrom').value; pl.to = $('#pnTo').value; go.disabled = true; go.textContent = 'Berechne …'; try { pl.res = await api('/plan/propose', { method: 'POST', body: { from: pl.from, to: pl.to } }); } catch (e) { toast(e.message, true); } renderView(); };
  if ($('#pnDrop')) $('#pnDrop').onclick = () => { pl.res = null; renderView(); };
  if ($('#pnApply')) $('#pnApply').onclick = async () => { try { const r = await api('/plan/apply', { method: 'POST', body: { proposals: pl.res.proposals } }); toast(`${r.ok} Einteilungen übernommen${r.skipped ? `, ${r.skipped} übersprungen` : ''}`); S.planner = null; await loadShifts(); renderView(); } catch (e) { toast(e.message, true); } };
}

// ---------- Schicht-Drawer ----------
async function openShift(id) { S.drawer = id; renderDrawer(); document.querySelectorAll('.shift[data-s]').forEach(el => el.classList.toggle('sel', Number(el.dataset.s) === id)); }
function renderDrawer() {
  const d = $('#drawer'); if (!d) return;
  document.body.classList.toggle('insp-open', !!S.drawer && S.shifts.some(x => x.id === S.drawer));
  if (!S.drawer) { d.innerHTML = ''; document.querySelectorAll('.shift.sel').forEach(el => el.classList.remove('sel')); return; }
  const s = S.shifts.find(x => x.id === S.drawer); if (!s) { S.drawer = null; d.innerHTML = ''; return; }
  const admin = isAdmin();
  const items = S.checklist.filter(c => s.gewerke.some(g => g.gewerk.id === c.gewerk_id && (admin || g.assignments.some(a => a.person_id === S.me.id))));
  const done = Object.fromEntries(s.checks.map(c => [c.item_id, c]));
  const mineHere = s.gewerke.flatMap(g => g.assignments).some(a => a.person_id === S.me.id);
  const isADL = s.gewerke.some(g => /abenddienst/i.test(g.gewerk.name) && g.assignments.some(a => a.person_id === S.me.id));
  d.innerHTML = `<div class="drawer-bg" id="dbg"></div><div class="drawer">
    <h2>${fmtD(s.date)} · ${kindName(s.kind)} <button class="x small" id="dclose">✕</button></h2>
    <div class="row mute">${s.start}–${s.end}${s.peak ? ' · ★ Spitzentag' : ''}${s.holiday ? ' · Sonn-/Feiertag' : ''}${admin ? `<button class="small right" id="editShift">Zeiten/Besetzung</button><button class="small danger" id="delShift">Löschen</button>` : ''}</div>
    ${s.note ? `<div class="card" style="margin-top:8px">${esc(s.note)}</div>` : ''}
    <div class="card" style="margin-top:10px"><h3>Vorstellungen</h3>${s.performances.length ? s.performances.map(p => `<div><b>${p.time}</b> ${esc(p.title)} <span class="mute">${esc(p.audience)}</span></div>`).join('') : '<span class="mute">keine</span>'}</div>
    <div class="card"><h3>Besetzung</h3>${s.gewerke.filter(g => g.demand || g.assignments.length || admin).map(g => {
      const rows = g.assignments.map(a => `<div class="slot ${a.status}"><div class="who">${a.status === 'frei' ? '<b>FREI – wer übernimmt?</b>' : `<b>${esc(a.person_name)}</b>${budgetOf(a.person_id, s.date).level !== 'ok' ? ` <span class="pill ${budgetOf(a.person_id, s.date).level}">${budgetOf(a.person_id, s.date).hours} h/Monat</span>` : ''}`}${a.status === 'angefragt' ? ' <span class="pill warn">wartet auf Freigabe</span>' : ''}${a.status === 'tausch' ? ' <span class="pill warn">🔄 sucht Tausch – bleibt eingeteilt, bis jemand übernimmt</span>' : ''}<small>Kommzeit ${a.arrive_calc} · bis ${a.actual_end || a.end_calc} · ${a.hours} h${a.note ? ' · ' + esc(a.note) : ''}</small></div>
        ${(a.status === 'frei' || a.status === 'tausch') && a.person_id !== S.me.id && (admin || canTake(g.gewerk.id)) ? `<button class="small primary" data-take="${a.id}" data-g="${g.gewerk.id}">Übernehmen</button>` : ''}
        ${a.status === 'fest' && (a.person_id === S.me.id || admin) ? `<button class="small" data-release="${a.id}" title="Schicht zum Tausch anbieten – du bleibst eingeteilt, bis jemand übernimmt">Tausch anbieten</button>` : ''}
        ${a.status === 'tausch' && (a.person_id === S.me.id || admin) ? `<button class="small" data-withdraw="${a.id}">Angebot zurückziehen</button>` : ''}
        ${a.checkin_ts ? `<span class="pill ok" title="eingecheckt">✓ ${a.actual_start}${a.actual_end ? '–' + a.actual_end : ''}</span>` : ''}
        ${a.status !== 'frei' && (admin || (a.person_id === S.me.id && !a.checkin_ts)) ? `<button class="small" data-times="${a.id}" title="Ist-Zeiten eintragen">Zeiten</button>` : ''}
        ${a.status === 'angefragt' && admin ? `<button class="small primary" data-approve="${a.id}">OK</button>` : ''}
        ${admin || a.person_id === S.me.id ? `<button class="small danger" data-del="${a.id}">✕</button>` : ''}</div>`).join('');
      const empties = Array.from({ length: g.missing }, () => `<div class="slot leer"><div class="who">offen</div>${myGw().includes(g.gewerk.id) ? `<button class="small primary" data-self="${g.gewerk.id}">Ich mache das</button>` : ''}${admin ? `<select data-assign="${g.gewerk.id}"><option value="">Person wählen…</option>${S.people.filter(p => p.active && p.gewerke.includes(g.gewerk.id)).map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}<option value="-1">— andere —</option></select>` : ''}</div>`).join('');
      return `<div class="gwhead"><span class="dot" style="background:${g.gewerk.color}"></span><b>${esc(g.gewerk.name)}</b><span class="mute">${g.filled}/${g.demand}</span><span class="pill ${g.missing ? 'bad' : 'ok'}">${g.missing ? g.missing + ' fehlt' : 'ok'}</span></div>${rows}${empties}`;
    }).join('')}</div>
    ${items.length ? `<div class="card"><h3>Checkliste</h3>${['start', 'ende'].map(ph => { const it = items.filter(i => i.phase === ph); return it.length ? `<div class="mute">${ph === 'start' ? 'Vor der Vorstellung' : 'Nach der Vorstellung'}</div>` + it.map(i => `<label class="check ${done[i.id] ? 'done' : ''}"><input type="checkbox" data-check="${i.id}" ${done[i.id] ? 'checked' : ''}> <span style="color:${gw(i.gewerk_id).color}">${gw(i.gewerk_id).short}</span> ${esc(i.text)}${done[i.id] ? `<small class="mute"> ${person(done[i.id].person_id)?.name.split(' ')[0] || ''}</small>` : ''}</label>`).join('') : ''; }).join('')}</div>` : ''}
    <div class="card"><h3>Aufgaben für diese Schicht</h3>${s.todos.map(t => `<label class="check ${t.done ? 'done' : ''}"><input type="checkbox" data-todo="${t.id}" ${t.done ? 'checked' : ''}> ${t.gewerk_id ? `<span style="color:${gw(t.gewerk_id).color}">${gw(t.gewerk_id).short}</span>` : ''} ${esc(t.text)}${t.done ? `<small class="mute"> ${esc(t.done_name || '')}</small>` : ''}${admin ? `<button class="small danger" data-deltodo="${t.id}">✕</button>` : ''}</label>`).join('') || '<span class="mute">keine</span>'}
      <div class="row" style="margin-top:6px"><input id="todoText" placeholder="Neue Aufgabe…" class="grow"><select id="todoGw" style="width:auto"><option value="">alle</option>${S.gewerke.filter(g => g.active).map(g => `<option value="${g.id}">${g.short}</option>`).join('')}</select><button class="small" id="todoAdd">+</button></div></div>
    <div class="card"><h3>Schichtbericht ${s.report ? `<span class="pill ok">von ${esc(s.report.person_name)} · ${fmtTs(s.report.ts)}</span>` : ''}</h3>
      ${s.report || isADL || admin || mineHere ? `<label>Wie lief es?</label><textarea id="rText" rows="3">${esc(s.report?.text || '')}</textarea><div class="row"><div class="grow"><label>Besucher ca.</label><input id="rVis" type="number" value="${s.report?.visitors ?? ''}"></div><div class="grow"><label>Kasse €</label><input id="rCash" type="number" step="0.01" value="${s.report?.cash ?? ''}"></div></div><label>Vorkommnisse / Schäden / Fehlzeiten</label><textarea id="rInc" rows="2">${esc(s.report?.incidents || '')}</textarea><button class="primary" id="rSave" style="margin-top:8px">Bericht speichern</button>` : '<span class="mute">noch kein Bericht</span>'}</div>
    <div class="card"><h3>Chat zu dieser Schicht</h3><button class="small" id="toChat">Zum Tages-Chat ${fmtD(s.date)}</button></div>
  </div>`;
  const close = () => { S.drawer = null; renderDrawer(); };
  $('#dbg').onclick = close; $('#dclose').onclick = close;
  const act = async (fn) => { try { const r = await fn(); if (r?.warnings?.length) toast('⚠ ' + r.warnings.join(' · '), true); } catch (e) { toast(e.message, true); } };
  d.querySelectorAll('[data-self]').forEach(b => b.onclick = () => act(() => api('/assign', { method: 'POST', body: { shift_id: s.id, gewerk_id: Number(b.dataset.self) } })));
  d.querySelectorAll('[data-take]').forEach(b => b.onclick = () => act(() => api('/assign', { method: 'POST', body: { shift_id: s.id, gewerk_id: Number(b.dataset.g), take_id: Number(b.dataset.take) } })));
  d.querySelectorAll('[data-assign]').forEach(sel => sel.onchange = () => { let pid = Number(sel.value); if (pid === -1) { const n = prompt('Name der Person (muss in „Leute“ angelegt sein):'); const pp = S.people.find(p => p.name.toLowerCase().startsWith((n || '').toLowerCase())); if (!pp) return toast('nicht gefunden', true); pid = pp.id; } if (pid) act(() => api('/assign', { method: 'POST', body: { shift_id: s.id, gewerk_id: Number(sel.dataset.assign), person_id: pid } })); });
  d.querySelectorAll('[data-release]').forEach(b => b.onclick = () => { const note = prompt('Schicht zum Tausch anbieten. Du bleibst eingeteilt, bis jemand mit passender Qualifikation sie übernimmt.\n\nKurzer Hinweis für die anderen (optional):', ''); if (note === null) return; act(() => api('/assign/' + b.dataset.release, { method: 'PUT', body: { action: 'release', note } })); });
  d.querySelectorAll('[data-withdraw]').forEach(b => b.onclick = () => act(() => api('/assign/' + b.dataset.withdraw, { method: 'PUT', body: { action: 'withdraw' } })));
  d.querySelectorAll('[data-approve]').forEach(b => b.onclick = () => act(() => api('/assign/' + b.dataset.approve, { method: 'PUT', body: { action: 'approve' } })));
  d.querySelectorAll('[data-times]').forEach(b => b.onclick = () => { const a = s.gewerke.flatMap(g => g.assignments).find(x => x.id === Number(b.dataset.times)); const actual_start = prompt('Tatsächlich gekommen um (HH:MM, leer = Plan)', a.actual_start || a.arrive_calc); if (actual_start === null) return; const actual_end = prompt('Tatsächlich gegangen um (HH:MM, leer = Plan)', a.actual_end || a.end_calc); if (actual_end === null) return; act(() => api('/assign/' + a.id, { method: 'PUT', body: { action: 'times', actual_start: actual_start || null, actual_end: actual_end || null, arrive: a.arrive } })); });
  d.querySelectorAll('[data-del]').forEach(b => b.onclick = () => confirm('Eintrag entfernen?') && act(() => api('/assign/' + b.dataset.del, { method: 'DELETE' })));
  d.querySelectorAll('[data-check]').forEach(c => c.onchange = () => act(() => api('/check', { method: 'POST', body: { shift_id: s.id, item_id: Number(c.dataset.check), done: c.checked } })));
  d.querySelectorAll('[data-todo]').forEach(c => c.onchange = () => act(() => api('/todos/' + c.dataset.todo, { method: 'PUT', body: { done: c.checked } })));
  d.querySelectorAll('[data-deltodo]').forEach(b => b.onclick = (e) => { e.preventDefault(); act(() => api('/todos/' + b.dataset.deltodo, { method: 'DELETE' })); });
  $('#todoAdd').onclick = () => { const t = $('#todoText').value.trim(); if (t) act(() => api('/todos', { method: 'POST', body: { shift_id: s.id, gewerk_id: Number($('#todoGw').value) || null, text: t } })); };
  if ($('#rSave')) $('#rSave').onclick = () => act(async () => { await api('/report', { method: 'POST', body: { shift_id: s.id, text: $('#rText').value, visitors: Number($('#rVis').value) || null, cash: Number($('#rCash').value) || null, incidents: $('#rInc').value } }); toast('Bericht gespeichert'); });
  $('#toChat').onclick = () => { S.chat = s.date; S.view = 'chat'; S.drawer = null; render(); };
  if (admin) {
    $('#editShift').onclick = async () => {
      const start = prompt('Schichtbeginn = erste Vorstellung (HH:MM)', s.start); if (start === null) return;
      const end = prompt('Schichtende (HH:MM)', s.end); if (end === null) return;
      const note = prompt('Notiz (z.B. Sonderveranstaltung)', s.note || ''); if (note === null) return;
      const demand = {}; for (const g of S.gewerke.filter(x => x.active)) { const v = prompt(`Soll ${g.name}`, s.gewerke.find(x => x.gewerk.id === g.id)?.demand ?? 0); if (v === null) return; demand[g.id] = Number(v); }
      act(() => api('/shifts/' + s.id, { method: 'PUT', body: { start, end, note, demand } }));
    };
    $('#delShift').onclick = () => confirm('Schicht samt Einteilung löschen?') && act(async () => { await api('/shifts/' + s.id, { method: 'DELETE' }); S.drawer = null; });
  }
}

// ---------- Mein Plan ----------
async function viewMine(m) {
  const mine = S.shifts.flatMap(s => s.gewerke.flatMap(g => g.assignments.filter(a => a.person_id === S.me.id).map(a => ({ s, g, a })))).sort((x, y) => x.s.date.localeCompare(y.s.date) || x.s.start.localeCompare(y.s.start));
  const me = await api('/people/' + S.me.id);
  const av = Object.fromEntries((await api('/availability')).map(a => [a.date, a]));
  const months = []; let d = S.season.start.slice(0, 7); while (d <= S.season.end.slice(0, 7)) { months.push(d); const [y, mo] = d.split('-').map(Number); d = `${mo === 12 ? y + 1 : y}-${String(mo === 12 ? 1 : mo + 1).padStart(2, '0')}`; }
  const hrs = await api('/hours?month=' + S.hoursMonth);
  const h = hrs.find(x => x.id === S.me.id) || { hours: 0, pay: 0, warnings: [] };
  const icsUrl = `${location.origin}/ics/huettenplan.ics?token=${me.token}`;
  // Ein-/Auschecken: heutige Schichten (und gestrige, falls nach Mitternacht noch nicht ausgecheckt)
  const tdy = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' }), ytd = new Date(Date.now() - 864e5).toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' });
  const hm = (ts) => new Date(ts).toLocaleTimeString('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' });
  const minus30 = (t) => { const x = (Number(t.slice(0, 2)) * 60 + Number(t.slice(3)) - 30 + 1440) % 1440; return `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`; };
  const todays = mine.filter(({ s, a }) => a.status !== 'frei' && (s.date === tdy || (s.date === ytd && a.checkin_ts && !a.checkout_ts)));
  const ciCard = todays.length ? `<div class="card ci-card"><h2>Heute</h2>${todays.map(({ s, g, a }) => `<div class="ci-row"><div class="grow"><span class="chip" style="background:${g.gewerk.color}">${esc(g.gewerk.name)}</span> <b>${a.arrive_calc}–${a.end_calc}</b> <span class="mute">${kindName(s.kind)}</span>
      <div class="mute">${!a.checkin_ts ? `Einchecken ab ${minus30(a.arrive_calc)}. Wer früher kommt, dem zählt die Zeit ab Kommzeit.` : !a.checkout_ts ? `Eingecheckt um ${hm(a.checkin_ts)} · zählt ab ${a.actual_start}` : `Erfasst: ${a.actual_start}–${a.actual_end} · ${a.hours} h`}</div></div>
      ${!a.checkin_ts ? `<button class="primary ci-btn" data-ci="${a.id}">✅ Ich bin da</button>` : !a.checkout_ts ? `<button class="primary ci-btn" data-co="${a.id}">🏁 Feierabend</button>` : '<span class="pill ok">✓ erledigt</span>'}</div>`).join('')}</div>` : '';
  m.innerHTML = `${ciCard}<div class="card"><h2>Mein Plan</h2>
    <div class="row"><div class="grow">${hoursBar(h, S.me)}</div></div>
    <div class="mute">Gewerke: ${myGw().map(id => `<span class="chip" style="background:${gw(id).color}">${esc(gw(id).name)}</span>`).join(' ') || 'keine zugeordnet'}</div>
    ${(() => {
      const row = ({ s, g, a }) => `<button class="ml-r ${a.status === 'tausch' ? 'warn' : ''}" data-open="${s.id}"><span class="dot" style="background:${g.gewerk.color}"></span><span class="ml-main"><b>${fmtD(s.date)}</b><small>${esc(g.gewerk.name)} · ${kindName(s.kind)}${a.status === 'tausch' ? ' · 🔄 Tausch angeboten' : a.status === 'angefragt' ? ' · angefragt' : ''}</small></span><span class="ml-side"><b>${a.arrive_calc}</b>–${a.actual_end || a.end_calc}<small>${a.hours} h${a.checkin_ts ? ' · ✓ eingecheckt' : ''}</small></span></button>`;
      const next = mine.filter(x => x.s.date >= tdy), past = mine.filter(x => x.s.date < tdy).reverse();
      return `<h3>Nächste Schichten</h3>${next.length ? `<div class="ml-list">${next.map(row).join('')}</div>` : '<p class="mute">Keine kommenden Schichten. Schau unter „Offen“.</p>'}
      ${past.length ? `<details class="ml-past"><summary>Vergangene Schichten (${past.length})</summary><div class="ml-list">${past.map(row).join('')}</div></details>` : ''}`;
    })()}
    <h3>Kalender-Abo</h3><p class="mute">Diesen Link in Apple/Google-Kalender als Abo einfügen, dann stehen deine Schichten mit Kommzeit automatisch im Handy:</p><input readonly value="${icsUrl}" onclick="this.select()"></div>
    <div class="card"><h3>Meine Verfügbarkeit</h3><p class="mute">Tage antippen: 1× = <b>kann nicht</b>, 2× = <b>unsicher</b>, 3× = wieder frei. Die Produktion sieht das bei der Planung.</p>
    ${months.map(ym => { const days = monthDays(ym); const first = new Date(ym + '-01T12:00:00').getDay(); return `<h3>${MON[Number(ym.slice(5)) - 1]}</h3><div class="cal">${WD.slice(1).concat(WD[0]).map(w => `<div class="off" style="border:none">${w}</div>`).join('')}${Array.from({ length: (first + 6) % 7 }, () => '<div class="off" style="border:none"></div>').join('')}${days.map(d => { const a = av[d]; const has = S.shifts.some(s => s.date === d); const mineDay = mine.some(x => x.s.date === d); return `<div data-av="${d}" class="${a?.status || ''} ${has ? '' : 'off'} ${mineDay ? 'has' : ''}" title="${esc(a?.note || '')}">${Number(d.slice(8))}</div>`; }).join('')}</div>`; }).join('')}</div>
    <div class="card"><h3>Meine Kontaktdaten</h3><label>Telefon</label><input id="mPhone" value="${esc(me.phone || '')}"><label>E-Mail</label><input id="mEmail" value="${esc(me.email || '')}"><label>Neue PIN (4 Ziffern, leer = unverändert)</label><input id="mPin" inputmode="numeric" maxlength="4" placeholder="••••" autocomplete="off"><button class="primary" id="mSave" style="margin-top:8px">Speichern</button></div>`;
  m.querySelectorAll('[data-open]').forEach(b => b.onclick = () => openShift(Number(b.dataset.open)));
  m.querySelectorAll('[data-ci],[data-co]').forEach(b => b.onclick = async () => {
    const co = !!b.dataset.co; if (co && !confirm('Schicht jetzt beenden (Feierabend)?')) return;
    try { await api('/assign/' + (b.dataset.ci || b.dataset.co), { method: 'PUT', body: { action: co ? 'checkout' : 'checkin' } }); toast(co ? 'Feierabend erfasst – danke!' : 'Eingecheckt – gute Schicht!'); } catch (e) { toast(e.message, true); }
  });
  m.querySelectorAll('[data-av]').forEach(el => el.onclick = async () => { if (el.classList.contains('off')) return; const d = el.dataset.av; const cur = av[d]?.status; const next = !cur ? 'no' : cur === 'no' ? 'maybe' : ''; let note = ''; if (next === 'no') note = prompt('Grund (optional)', '') ?? ''; await api('/availability', { method: 'POST', body: { date: d, status: next, note } }); renderView(); });
  $('#mSave').onclick = async () => { try { await api('/people/' + S.me.id, { method: 'PUT', body: { phone: $('#mPhone').value, email: $('#mEmail').value, pin: $('#mPin').value.trim() } }); $('#mPin').value = ''; toast('gespeichert'); } catch (e) { toast(e.message, true); } };
}
function hoursBar(h, p) {
  const budget = p.fixed ? Math.max(h.hours, 1) : (p.budget_month || 40); const pct = Math.min(100, Math.round(h.hours / budget * 100));
  const cls = h.hours > budget ? 'bad' : h.hours > budget * 0.85 ? 'warn' : '';
  return `<div class="row"><b>${MON[Number(S.hoursMonth.slice(5)) - 1]}</b><span class="${cls === 'bad' ? 'over' : cls === 'warn' ? 'near' : ''}">${h.hours} h von ${budget} h</span><span class="mute">≈ ${h.pay.toFixed(2)} €</span></div><div class="bar ${cls}"><i style="width:${pct}%"></i></div>${h.warnings?.length ? `<div class="pill bad" style="margin-top:4px">${esc(h.warnings.join(' · '))}</div>` : ''}`;
}

// ---------- Offen ----------
function viewOpen(m) {
  const rows = [];
  for (const s of S.shifts) if (s.date >= today()) for (const g of s.gewerke) {
    if (S.filterGw && g.gewerk.id !== Number(S.filterGw)) continue;
    for (const a of g.assignments.filter(a => a.status === 'frei' || (a.status === 'tausch' && a.person_id !== S.me.id))) rows.push({ s, g, a });
    for (let i = 0; i < g.missing; i++) rows.push({ s, g });
  }
  const mineOnly = !isAdmin() && myGw().length;
  const list = rows.filter(r => !mineOnly || (r.a ? canTake(r.g.gewerk.id) : myGw().includes(r.g.gewerk.id)));
  m.innerHTML = `<div class="card"><div class="row"><h2 style="margin:0">Offene Schichten</h2><select id="fgw" style="width:auto" class="right"><option value="">alle Gewerke</option>${S.gewerke.filter(g => g.active).map(g => `<option value="${g.id}" ${S.filterGw == g.id ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}</select></div>
    <p class="mute">${mineOnly ? 'Es werden nur Schichten deiner Gewerke gezeigt.' : ''} Gestrichelt = Tausch gesucht: die Person bleibt eingeteilt, bis du übernimmst. Kasse und Einlass können untereinander tauschen.</p>
    <table><tr><th>Datum</th><th>Schicht</th><th>Gewerk</th><th>Kommzeit</th><th></th></tr>${list.map(({ s, g, a }) => `<tr><td>${fmtD(s.date)}</td><td>${kindName(s.kind)} ${s.start}–${s.end}</td><td><span class="chip ${a ? 'frei' : ''}" style="background:${g.gewerk.color}">${esc(g.gewerk.name)}</span>${a?.status === 'tausch' ? `<small class="mute"> von ${esc(a.person_name || '')}</small>` : ''}${a?.note ? `<small class="mute"> ${esc(a.note)}</small>` : ''}</td><td>${a ? a.arrive_calc : '–'}</td><td><button class="small primary" data-s="${s.id}" data-g="${g.gewerk.id}" data-a="${a?.id || ''}">${a ? 'Übernehmen' : 'Ich mache das'}</button> <button class="small" data-open="${s.id}">Details</button></td></tr>`).join('') || '<tr><td colspan="5" class="mute">Nichts offen 🎉</td></tr>'}</table></div>`;
  $('#fgw').onchange = (e) => { S.filterGw = e.target.value; renderView(); };
  m.querySelectorAll('[data-open]').forEach(b => b.onclick = () => openShift(Number(b.dataset.open)));
  m.querySelectorAll('[data-s]').forEach(b => b.onclick = async () => { try { const r = await api('/assign', { method: 'POST', body: { shift_id: Number(b.dataset.s), gewerk_id: Number(b.dataset.g), take_id: b.dataset.a ? Number(b.dataset.a) : undefined } }); toast(r.warnings?.length ? '⚠ ' + r.warnings.join(' · ') : 'Eingetragen', !!r.warnings?.length); } catch (e) { toast(e.message, true); } });
}

// ---------- Chat ----------
async function viewChat(m) {
  const chans = await api('/channels');
  const msgs = await api('/messages?channel=' + encodeURIComponent(S.chat));
  const names = ['allgemein', ...chans.map(c => c.channel).filter(c => c !== 'allgemein')];
  const dayChans = S.shifts.filter(s => s.date >= today()).map(s => s.date).filter((d, i, a) => a.indexOf(d) === i).slice(0, 10);
  for (const d of dayChans) if (!names.includes(d)) names.push(d);
  m.innerHTML = `<div class="card chat"><div class="chlist">${names.map(c => `<button class="small ${S.chat === c ? 'active' : ''}" data-ch="${c}">${/^\d{4}/.test(c) ? fmtD(c) : c === 'allgemein' ? '📣 Allgemein' : esc(c)}</button>`).join('')}</div>
    <div class="msgs" id="msgs">${msgs.filter(x => x.pinned).map(renderMsg).join('')}${msgs.filter(x => !x.pinned).map(renderMsg).join('') || '<div class="mute">Noch keine Nachrichten.</div>'}</div>
    <div class="row" style="margin-top:8px"><textarea id="ctext" rows="2" class="grow" placeholder="Nachricht an ${/^\d{4}/.test(S.chat) ? 'alle am ' + fmtD(S.chat) : 'alle'}…"></textarea>${isAdmin() ? '<label style="margin:0"><input type="checkbox" id="cpin" style="width:auto"> anpinnen</label>' : ''}<button class="primary" id="csend">Senden</button></div></div>`;
  m.querySelectorAll('[data-ch]').forEach(b => b.onclick = () => { S.chat = b.dataset.ch; renderView(); });
  const box = $('#msgs'); box.scrollTop = box.scrollHeight;
  const send = async () => { const t = $('#ctext').value.trim(); if (!t) return; await api('/messages', { method: 'POST', body: { channel: S.chat, text: t, pinned: $('#cpin')?.checked } }); $('#ctext').value = ''; renderView(); };
  $('#csend').onclick = send; $('#ctext').onkeydown = e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) send(); };
  m.querySelectorAll('[data-mdel]').forEach(b => b.onclick = async () => { await api('/messages/' + b.dataset.mdel, { method: 'DELETE' }); renderView(); });
  m.querySelectorAll('[data-mpin]').forEach(b => b.onclick = async () => { await api('/messages/' + b.dataset.mpin, { method: 'PUT', body: { pinned: b.dataset.v === '1' } }); renderView(); });
}
const renderMsg = (x) => `<div class="msg ${x.pinned ? 'pinned' : ''}"><b>${esc(x.name || '?')}</b><span class="ts">${fmtTs(x.ts)}</span>${isAdmin() ? `<button class="small" data-mpin="${x.id}" data-v="${x.pinned ? 0 : 1}" style="float:right">${x.pinned ? 'lösen' : '📌'}</button>` : ''}${isAdmin() || x.person_id === S.me.id ? `<button class="small" data-mdel="${x.id}" style="float:right">✕</button>` : ''}<p>${esc(x.text)}</p></div>`;

// ---------- Aufgaben ----------
async function viewTodos(m) {
  const todos = await api('/todos');
  m.innerHTML = `<div class="card"><h2>Aufgaben</h2><p class="mute">Allgemeine Aufgaben je Gewerk (ohne Datum) und Aufgaben zu einzelnen Schichten. Wer abhakt, wird gespeichert.</p>
    <div class="row"><input id="tText" class="grow" placeholder="Neue allgemeine Aufgabe…"><select id="tGw" style="width:auto"><option value="">alle Gewerke</option>${S.gewerke.filter(g => g.active).map(g => `<option value="${g.id}">${esc(g.name)}</option>`).join('')}</select><button class="primary" id="tAdd">+</button></div>
    <table style="margin-top:10px"><tr><th></th><th>Aufgabe</th><th>Gewerk</th><th>Schicht</th><th>Erledigt</th><th></th></tr>${todos.map(t => `<tr class="${t.done ? 'ok' : ''}"><td><input type="checkbox" data-todo="${t.id}" ${t.done ? 'checked' : ''} style="width:auto"></td><td ${t.done ? 'style="text-decoration:line-through;color:var(--mute)"' : ''}>${esc(t.text)}</td><td>${t.gewerk_id ? `<span class="chip" style="background:${gw(t.gewerk_id).color}">${gw(t.gewerk_id).short}</span>` : '<span class="mute">alle</span>'}</td><td>${t.date ? `<a href="#" data-open="${t.shift_id}">${fmtD(t.date)} ${t.kind}</a>` : '<span class="mute">allgemein</span>'}</td><td class="mute">${t.done ? `${esc(t.done_name || '')} ${fmtTs(t.done_ts)}` : ''}</td><td>${isAdmin() ? `<button class="small danger" data-del="${t.id}">✕</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="6" class="mute">keine</td></tr>'}</table></div>`;
  $('#tAdd').onclick = async () => { const t = $('#tText').value.trim(); if (!t) return; await api('/todos', { method: 'POST', body: { text: t, gewerk_id: Number($('#tGw').value) || null } }); renderView(); };
  m.querySelectorAll('[data-todo]').forEach(c => c.onchange = async () => { await api('/todos/' + c.dataset.todo, { method: 'PUT', body: { done: c.checked } }); renderView(); });
  m.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => { await api('/todos/' + b.dataset.del, { method: 'DELETE' }); renderView(); });
  m.querySelectorAll('[data-open]').forEach(b => b.onclick = (e) => { e.preventDefault(); openShift(Number(b.dataset.open)); });
}

// ---------- Stunden ----------
async function viewHours(m) {
  const rows = await api('/hours?month=' + S.hoursMonth);
  const months = []; let d = S.season.start.slice(0, 7); while (d <= S.season.end.slice(0, 7)) { months.push(d); const [y, mo] = d.split('-').map(Number); d = `${mo === 12 ? y + 1 : y}-${String(mo === 12 ? 1 : mo + 1).padStart(2, '0')}`; }
  const limit = S.hoursMonth.startsWith('2027') ? S.rules.minijob_2027 : S.rules.minijob_2026;
  m.innerHTML = `<div class="card"><div class="row"><h2 style="margin:0">Stunden</h2><select id="hm" style="width:auto">${months.map(x => `<option value="${x}" ${x === S.hoursMonth ? 'selected' : ''}>${MON[Number(x.slice(5)) - 1]} ${x.slice(0, 4)}</option>`).join('')}</select>${rows[0]?.locked ? '<span class="pill ok">✓ freigegeben &amp; gesperrt</span>' : ''}${isAdmin() ? `<button class="small right" id="hLock">${rows[0]?.locked ? 'Freigabe aufheben' : 'Monat freigeben &amp; sperren'}</button><a href="/api/hours.csv?month=${S.hoursMonth}">CSV für Lohnabrechnung</a>` : ''}</div>
    <p class="mute">Grün = im Budget, Gelb = über 85 %, Rot = Budget oder Minijob-Grenze (${limit} €/Monat) überschritten. Stunden = Kommzeit bis Schichtende, bzw. Check-in/Feierabend (früher kommen zählt ab Kommzeit). Zeile antippen für Details; Abweichungen über 15 Min. sind gelb markiert. Nach dem Freigeben sind die Stunden des Monats festgeschrieben: keine Zeiten, kein Einteilen, Tauschen oder Löschen mehr, und spätere Änderungen an Stundensätzen wirken nicht rückwirkend.</p>
    <table><tr><th>Name</th><th>Form</th><th class="h">Stunden</th><th>Budget</th><th>Betrag</th><th>Hinweise</th></tr>${rows.map(r => { const pct = r.hours / (r.budget_month || 1); const cls = r.warnings.length || pct > 1 ? 'bad' : pct > .85 ? 'warn' : 'ok'; return `<tr class="${cls}" data-p="${r.id}"><td><b>${esc(r.name)}</b></td><td class="mute">${r.employment}</td><td class="h"><b>${r.hours} h</b></td><td>${r.budget_month} h<div class="bar ${cls === 'ok' ? '' : cls}"><i style="width:${Math.min(100, pct * 100)}%"></i></div></td><td>${r.pay.toFixed(2)} €</td><td class="mute">${esc(r.warnings.join(' · '))}${r.lines.some(l => l.flags.length) ? ` <span class="pill warn">${r.lines.filter(l => l.flags.length).length}× prüfen</span>` : ''}</td></tr><tr class="detail" data-d="${r.id}" style="display:none"><td colspan="6"><table>${r.lines.map(l => `<tr><td>${fmtD(l.date)}</td><td>${l.kind}</td><td>${esc(l.gewerk)}</td><td>${l.start}–${l.end}${l.source === 'checkin' ? ' <span class="pill ok" title="per Check-in erfasst">✓</span>' : l.source === 'manuell' ? ' <span class="mute">(manuell)</span>' : ''}</td><td>${l.hours} h</td><td>${l.pay.toFixed(2)} €</td><td>${l.holiday ? '<span class="pill warn">So/Feiertag</span>' : ''}${l.flags.map(f => ` <span class="pill warn">${esc(f)}</span>`).join('')}</td></tr>`).join('') || '<tr><td class="mute">keine Schichten</td></tr>'}</table></td></tr>`; }).join('')}</table></div>`;
  $('#hm').onchange = e => { S.hoursMonth = e.target.value; renderView(); };
  if ($('#hLock')) $('#hLock').onclick = async () => { const lock = !rows[0]?.locked; if (lock && !confirm('Monat freigeben? Danach kann niemand die Zeiten mehr ändern, auch kein Ein-/Auschecken.')) return; try { await api('/hours/lock', { method: 'PUT', body: { month: S.hoursMonth, locked: lock } }); renderView(); } catch (e) { toast(e.message, true); } };
  m.querySelectorAll('tr[data-p]').forEach(tr => tr.onclick = () => { const d = m.querySelector(`tr[data-d="${tr.dataset.p}"]`); d.style.display = d.style.display === 'none' ? '' : 'none'; });
}

// ---------- Leute ----------
function viewPeople(m) {
  const admin = isAdmin();
  const EMP = { teilzeit: 'Teilzeit', minijob: 'Minijob', midijob: 'Midijob', werkstudent: 'Werkstudent:in', kurzfristig: 'kurzfristig', leitung: 'Leitung', sonstige: 'sonstige' };
  m.innerHTML = `<div class="card"><div class="row"><h2 style="margin:0">Leute</h2>${admin ? '<button class="primary right" id="pAdd">+ Person</button>' : ''}</div>
    <table><tr><th>Name</th><th>Gewerke</th><th>Telefon</th><th class="hide-m">E-Mail</th>${admin ? '<th>Form</th><th>Budget</th><th>PIN</th><th></th>' : ''}</tr>${S.people.filter(p => p.active || admin).map(p => `<tr style="${p.active ? '' : 'opacity:.4'}"><td><b>${esc(p.name)}</b>${p.role === 'admin' ? ' <span class="pill ok">Admin</span>' : ''}${p.fixed ? ' <span class="pill warn" title="Der Planer teilt diese Person nicht ein">fix</span>' : ''}${p.available_from || p.available_until ? `<small class="mute"> ${p.available_from ? 'ab ' + fmtD(p.available_from) : ''}${p.available_until ? ' bis ' + fmtD(p.available_until) : ''}</small>` : ''}</td><td>${p.gewerke.map(id => `<span class="chip" style="background:${gw(id).color}">${gw(id).short}</span>`).join(' ')}</td><td>${p.phone ? `<a href="tel:${esc(p.phone)}">${esc(p.phone)}</a> <a href="https://wa.me/${esc(p.phone.replace(/[^0-9]/g, '').replace(/^0/, '49'))}" target="_blank" title="WhatsApp">💬</a>` : ''}</td><td class="hide-m">${p.email ? `<a href="mailto:${esc(p.email)}">${esc(p.email)}</a>` : ''}</td>${admin ? `<td class="mute">${EMP[p.employment] || p.employment}</td><td class="mute">${p.fixed ? 'fix: nur eingetragene Schichten' : `${p.budget_month} h/M · ${p.budget_week} h/W`}</td><td class="mute" data-pin="${p.id}">•••• <button class="small">zeigen</button></td><td><button class="small" data-edit="${p.id}">Bearbeiten</button></td>` : ''}</tr>`).join('')}</table>
    ${admin ? '<p class="mute" style="margin-top:10px">Zugang: Link zur App + persönliche PIN weitergeben. Stundenbudget bei Minijob mit 15 €/h: 40 h (2026) bzw. 42 h (2027) im Monat.</p>' : ''}</div><div id="pForm"></div>`;
  if (!admin) return;
  $('#pAdd').onclick = () => personForm({ gewerke: [], main_gewerke: [], employment: 'teilzeit', budget_month: 40, budget_week: 20, role: 'staff', active: 1 });
  m.querySelectorAll('[data-edit]').forEach(b => b.onclick = async () => personForm(await api('/people/' + b.dataset.edit)));
  m.querySelectorAll('[data-pin] button').forEach(b => b.onclick = async () => { const p = await api('/people/' + b.parentElement.dataset.pin); b.parentElement.innerHTML = `<b>${p.pin}</b>`; });
}
function personForm(p) {
  const EMP = ['teilzeit', 'minijob', 'midijob', 'werkstudent', 'kurzfristig', 'leitung', 'sonstige'];
  $('#pForm').innerHTML = `<div class="card"><h3>${p.id ? 'Bearbeiten' : 'Neue Person'}</h3>
    <label>Name</label><input id="fName" value="${esc(p.name || '')}"><div class="row"><div class="grow"><label>Telefon</label><input id="fPhone" value="${esc(p.phone || '')}"></div><div class="grow"><label>E-Mail</label><input id="fEmail" value="${esc(p.email || '')}"></div></div>
    <label>Gewerke</label><div class="row">${S.gewerke.filter(g => g.active).map(g => `<label style="margin:0"><input type="checkbox" data-g="${g.id}" ${p.gewerke.includes(g.id) ? 'checked' : ''} style="width:auto"> ${esc(g.name)}</label>`).join('')}</div>
    <label>Hauptgewerke (bevorzugt; leer = alle gleich)</label><div class="row">${S.gewerke.filter(g => g.active).map(g => `<label style="margin:0"><input type="checkbox" data-mg="${g.id}" ${(p.main_gewerke || []).includes(g.id) ? 'checked' : ''} style="width:auto"> ${esc(g.short)}</label>`).join('')}<label style="margin:0 0 0 auto"><input type="checkbox" id="fFixed" ${p.fixed ? 'checked' : ''} style="width:auto"> Schichten fix (Planer teilt nicht ein)</label></div>
    <div class="row"><div class="grow"><label>Verfügbar ab (leer = ganze Saison)</label><input id="fFrom" type="date" value="${p.available_from || ''}"></div><div class="grow"><label>Verfügbar bis</label><input id="fUntil" type="date" value="${p.available_until || ''}"></div></div>
    <div class="row"><div class="grow"><label>Beschäftigungsform</label><select id="fEmp">${EMP.map(e => `<option ${p.employment === e ? 'selected' : ''}>${e}</option>`).join('')}</select></div><div class="grow"><label>Budget h/Monat</label><input id="fBm" type="number" value="${p.budget_month}"></div><div class="grow"><label>Budget h/Woche</label><input id="fBw" type="number" value="${p.budget_week}"></div></div>
    <div class="row"><div class="grow"><label>Rolle</label><select id="fRole"><option value="staff" ${p.role === 'staff' ? 'selected' : ''}>Mitarbeiter:in</option><option value="admin" ${p.role === 'admin' ? 'selected' : ''}>Admin (Produktion/ADL)</option></select></div><div class="grow"><label>PIN (leer = automatisch)</label><input id="fPin" value="${esc(p.pin || '')}"></div><div class="grow"><label>Aktiv</label><select id="fAct"><option value="1" ${p.active ? 'selected' : ''}>ja</option><option value="0" ${!p.active ? 'selected' : ''}>nein</option></select></div></div>
    <label>Notizen (Vertrag, Verfügbarkeit, Semesterferien …)</label><textarea id="fNotes" rows="2">${esc(p.notes || '')}</textarea>
    <div class="row" style="margin-top:10px"><button class="primary" id="fSave">Speichern</button><button id="fCancel">Abbrechen</button></div></div>`;
  // Formular steht unter der (langen) Liste: hinscrollen, nach Speichern/Abbrechen zurück zur Person
  const back = () => { $('#pForm').innerHTML = ''; document.querySelector(`[data-edit="${p.id}"]`)?.closest('tr')?.scrollIntoView({ block: 'center' }); };
  $('#pForm').scrollIntoView({ behavior: 'smooth', block: 'start' }); $('#fName').focus({ preventScroll: true });
  $('#fCancel').onclick = back;
  $('#fSave').onclick = async () => {
    const body = { name: $('#fName').value.trim(), phone: $('#fPhone').value.trim(), email: $('#fEmail').value.trim(), gewerke: [...document.querySelectorAll('#pForm [data-g]:checked')].map(c => Number(c.dataset.g)), employment: $('#fEmp').value, budget_month: Number($('#fBm').value), budget_week: Number($('#fBw').value), main_gewerke: [...document.querySelectorAll('#pForm [data-mg]:checked')].map(c => Number(c.dataset.mg)), fixed: $('#fFixed').checked ? 1 : 0, available_from: $('#fFrom').value, available_until: $('#fUntil').value, role: $('#fRole').value, pin: $('#fPin').value.trim() || undefined, active: Number($('#fAct').value), notes: $('#fNotes').value };
    if (!body.name) return toast('Name fehlt', true);
    try { const r = p.id ? await api('/people/' + p.id, { method: 'PUT', body }) : await api('/people', { method: 'POST', body }); toast(r.pin ? `Angelegt. PIN: ${r.pin}` : 'gespeichert'); back(); } catch (e) { toast(e.message, true); }
  };
}

// ---------- Spielplan ----------
const addDays = (d, n) => { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + n); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
async function viewSpielplan(m) {
  const perfs = await api('/performances');
  const byDate = {}; for (const p of perfs) (byDate[p.date] ||= []).push(p);
  for (const d in byDate) byDate[d].sort((a, b) => a.time.localeCompare(b.time));
  S.spStart ||= today();
  const days = Array.from({ length: 5 }, (_, i) => addDays(S.spStart, i));
  const n = days.reduce((c, d) => c + (byDate[d]?.length || 0), 0);
  m.innerHTML = `<div class="card"><div class="row"><h2 style="margin:0">Spielplan</h2>${isAdmin() ? `<button class="right small" id="imp" title="Termine aus der Google-Tabelle „Spielplan neu“ (über GitHub monbijou-intern, stündlich aktualisiert)">Aus „Spielplan neu“ aktualisieren</button><button class="small" id="ghTok" title="Zugangsschlüssel für das private GitHub-Repo monbijou-intern">GitHub-Zugang</button><button class="small" id="csv">CSV einfügen</button><button class="small" id="addP">+ Vorstellung</button>` : ''}</div>
    <p class="mute">Aus dem Spielplan entstehen die Schichten automatisch, je Gewerk: Beginn = erstes Stück − Vorlauf, Ende = Beginn des letzten Stücks + „Ende nach letztem Stück“ (z. B. Kasse 75/30, Einlass und BA 60/105, ADL 120/105 min). Ist ein Gewerk länger als „Teilen ab“ im Einsatz, wird seine Zeit in der Mitte geteilt (Übergabe an die zweite Schicht). Schulvorstellungen Mo–Fr vormittags bekommen eine eigene Frühschicht nur mit ADL. Einstellbar unter „Einstellungen“.</p>
    <div class="plan-controls"><button id="spPrev">‹</button><button id="spToday" class="small">Heute</button><button id="spNext">›</button><b>${fmtD(days[0])} – ${fmtD(days[4])}</b><span class="mute">${n} Vorstellungen · ${perfs.length} gesamt</span></div>
    <div class="sp-week">${days.map(d => `<div class="sp-day ${d === today() ? 'today' : ''}"><div class="sp-h">${fmtD(d)}</div>${(byDate[d] || []).map(p => `<div class="sp-ev"><div class="sp-time">${esc(p.time)}${isAdmin() ? ` <a href="#" data-delp="${p.id}" style="color:var(--bad)" title="Löschen">✕</a>` : ''}</div><div class="sp-title">${esc(p.title)}</div>${p.audience ? `<div class="mute">${esc(p.audience)}</div>` : ''}</div>`).join('') || '<div class="empty">–</div>'}</div>`).join('')}</div></div>`;
  $('#spPrev').onclick = () => { S.spStart = addDays(S.spStart, -5); renderView(); };
  $('#spNext').onclick = () => { S.spStart = addDays(S.spStart, 5); renderView(); };
  $('#spToday').onclick = () => { S.spStart = today(); renderView(); };
  if (!isAdmin()) return;
  $('#imp').onclick = async () => {
    toast('Lese „Spielplan neu“ …');
    try {
      const d = await api('/performances/import', { method: 'POST', body: { dry: true } });
      if (!d.ok) return toast(d.error, true);
      if (!d.added && !d.removed) return toast(`Spielplan ist aktuell (Stand ${fmtTs(d.stand)})`);
      const list = (t, l) => l.length ? `\n\n${t}:\n` + l.slice(0, 15).join('\n') + (l.length > 15 ? `\n… und ${l.length - 15} weitere` : '') : '';
      if (!confirm(`„Spielplan neu“ (Stand ${fmtTs(d.stand)}), ab morgen:\n${d.addList.length} Termine neu, ${d.removeList.length} Termine entfallen, ${d.renamed} Titel geändert (gleiche Zeit).${list('Neu', d.addList)}${list('Entfällt', d.removeList)}\n\nÜbernehmen? Die Schichten werden danach neu berechnet; von Hand geänderte Schichten bleiben.`)) return;
      const r = await api('/performances/import', { method: 'POST' });
      if (r.ok) { toast(`${r.added} neu, ${r.removed} entfernt, ${r.shifts} Schichten angelegt`); renderView(); } else toast(r.error, true);
    } catch (e) { toast(e.message, true); }
  };
  $('#ghTok').onclick = async () => { const token = prompt('GitHub-Zugangsschlüssel (Fine-grained Token mit Lesezugriff auf „Contents“ von MonbijouTheater/monbijou-intern).\nLeer lassen = Anmeldung dieses Macs (gh) verwenden.'); if (token === null) return; await api('/performances/token', { method: 'PUT', body: { token } }); toast(token ? 'Zugang gespeichert' : 'Zugang entfernt'); };
  $('#csv').onclick = async () => { const csv = prompt('Zeilen im Format JJJJ-MM-TT;HH:MM;Titel;Zielgruppe (eine pro Zeile, mit Umbruch einfügen):'); if (!csv) return; const r = await api('/performances', { method: 'POST', body: { csv } }); toast(`${r.added} Termine, ${r.shifts} Schichten neu`); renderView(); };
  $('#addP').onclick = async () => { const date = prompt('Datum JJJJ-MM-TT'); if (!date) return; const time = prompt('Uhrzeit HH:MM'); const title = prompt('Titel'); const audience = prompt('Zielgruppe (Kinder/Familie/Erwachsene/Gastspiel)', 'Erwachsene'); await api('/performances', { method: 'POST', body: { date, time, title, audience } }); renderView(); };
  m.querySelectorAll('[data-delp]').forEach(a => a.onclick = async (e) => { e.preventDefault(); await api('/performances/' + a.dataset.delp, { method: 'DELETE' }); renderView(); });
}

// ---------- Einstellungen ----------
function viewSettings(m) {
  const r = S.rules, s = S.season;
  const sel = (ph) => `<select><option ${ph === 'start' ? 'selected' : ''}>start</option><option ${ph === 'ende' ? 'selected' : ''}>ende</option></select>`;
  function clRow(c) { return `<tr><td><select>${S.gewerke.map(g => `<option value="${g.id}" ${g.id === c.gewerk_id ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}</select></td><td>${sel(c.phase)}</td><td><input value="${esc(c.text)}"></td><td><button class="small danger" onclick="this.closest('tr').remove()">✕</button></td></tr>`; }
  m.innerHTML = `<div class="card up-card"><h2>Update</h2><p class="mute" id="upInfo">Prüfe, ob es eine neue Version gibt …</p><button class="primary" id="upGo">Aktualisieren und neu laden</button></div>
    <div class="card"><h2>Gewerke / Positionen</h2><p class="mute">Neue Zeile = neues Gewerk. Vorlauf = Minuten vor dem ersten Stück des Tages. Ende = Minuten nach Beginn des letzten Stücks (z. B. Kasse 30, Einlass 105). Teilen ab = länger im Einsatz → Zeit wird in der Mitte auf zwei Schichten geteilt. Soll = Standardbesetzung je Schicht; ★ = Spitzentage.</p>
    <table id="gwt"><tr><th>Name</th><th>Kurz</th><th>€/h</th><th>Vorlauf</th><th>Ende nach letztem Stück</th><th>Teilen ab (min)</th><th>Soll Tag</th><th>Soll Abend</th><th>Soll ★</th><th>Farbe</th><th>Aktiv</th></tr>${S.gewerke.map(g => gwRow(g)).join('')}</table><p class="mute">Einlass und BA: Soll gilt <b>je spielender Hütte</b> (Wilhelm und Jakob haben eigene Zeiten). Frühschicht am Schulvormittag: eine ADL je Hütte mit Schulvorstellung, sonst niemand.</p><button class="small" id="gwAdd" style="margin-top:6px">+ Gewerk</button> <button class="primary" id="gwSave">Gewerke speichern</button></div>
    <div class="card"><h2>Regeln</h2><div class="row">
      <div class="grow"><label>Saison von</label><input id="rS" type="date" value="${s.start}"></div><div class="grow"><label>bis</label><input id="rE" type="date" value="${s.end}"></div>
      <div class="grow"><label>Tag/Abend-Grenze</label><input id="rCut" value="${r.day_cutoff}"></div><div class="grow"><label>Spieldauer letztes Stück (min)</label><input id="rPlay" type="number" value="${r.play_min ?? 60}"></div><div class="grow"><label>Nachlauf nach Ende des letzten Stücks (min)</label><input id="rAfter" type="number" value="${r.after_min}"></div><div class="grow"><label>Nachlauf mindestens (min)</label><input id="rAfterMin" type="number" value="${r.after_min_floor ?? 90}"></div><div class="grow"><label>Schulvormittag: ADL bis letztes Stück + (min)</label><input id="rSchoolAfter" type="number" value="${r.school_after_min ?? 120}"></div><div class="grow"><label>Planer: Schicht höchstens (min)</label><input id="rMaxShift" type="number" value="${r.max_shift_min ?? 360}"></div></div>
      <div class="row"><div class="grow"><label>Arbeitstag teilen</label><select id="rMode"><option value="half" ${r.split_mode !== 'off' ? 'selected' : ''}>je Gewerk in der Mitte, wenn länger als „Teilen ab“</option><option value="off" ${r.split_mode === 'off' ? 'selected' : ''}>nie teilen (eine Schicht pro Tag)</option></select></div><div class="grow"><label>Keine Schulvorstellungen (Ferien, MM-TT..MM-TT, mit Komma getrennt)</label><input id="rNoSchool" value="${esc((r.no_school || []).join(', '))}"></div></div>
      <div class="row"><div class="grow"><label>Minijob-Grenze 2026 €</label><input id="rM26" type="number" value="${r.minijob_2026}"></div><div class="grow"><label>Minijob-Grenze 2027 €</label><input id="rM27" type="number" value="${r.minijob_2027}"></div><div class="grow"><label>max. h/Tag</label><input id="rMax" type="number" value="${r.max_day_h}"></div></div>
      <div class="row"><div class="grow"><label>Spitzentage von</label><input id="rPf" type="date" value="${r.peak_from}"></div><div class="grow"><label>bis</label><input id="rPt" type="date" value="${r.peak_to}"></div><div class="grow"><label>Spitzen-Wochentage</label><div class="row">${WD.map((w, i) => `<label style="margin:0"><input type="checkbox" data-pd="${i}" ${r.peak_days.includes(i) ? 'checked' : ''} style="width:auto"> ${w}</label>`).join('')}</div></div></div>
      <div class="row"><div class="grow"><label>Entweder-oder-Tage (MM-TT, mit Komma getrennt; wer an einem arbeitet, nicht an den anderen)</label><input id="rExcl" value="${(r.exclusive_days || ['12-24', '12-31']).join(',')}"></div><div class="grow"><label>ADL bis einschließlich (Datum) wie eingetragen lassen</label><input id="rAdlFix" type="date" value="${r.adl_fixed_until || ''}"></div><div class="grow"><label>Freier Tag pro Woche</label><select id="rFree"><option value="1" ${r.free_day !== false ? 'selected' : ''}>ja, wenn möglich</option><option value="0" ${r.free_day === false ? 'selected' : ''}>nein</option></select></div></div>
      <label>Schichttausch</label><select id="rSwap"><option value="direct" ${r.swap_mode === 'direct' ? 'selected' : ''}>direkt – Übernahme gilt sofort, Admin wird im Protokoll informiert</option><option value="approve" ${r.swap_mode === 'approve' ? 'selected' : ''}>mit Freigabe – Übernahme bleibt „angefragt“, bis ein Admin bestätigt</option></select>
      <button class="primary" id="rSave" style="margin-top:10px">Regeln speichern</button> <span class="mute">Beim Speichern werden alle nicht von Hand geänderten Schichten neu berechnet; von Hand geänderte Schichten (Zeiten/Besetzung) bleiben unverändert.</span></div>
    <div class="card ci-set"><h2>Ein- und Auschecken</h2><p class="mute">Ab diesem Tag werden vergangene Schichten ohne Check-in unter „Stunden“ als „ohne Check-in“ markiert. Den Tag eintragen, an dem das Personal mit der App startet. Einchecken selbst geht immer.</p>
      <div class="row"><div><label>Check-in ab</label><input id="ciSince" type="date" value="${S.checkin_since || ''}"></div><button class="primary" id="ciSave" style="align-self:flex-end">Speichern</button></div></div>
    <div class="card"><h2>Checklisten je Gewerk</h2><p class="mute">Werden in jeder Schicht angezeigt und abgehakt. Phase: start = vor der Vorstellung, ende = danach.</p><table id="clt"><tr><th>Gewerk</th><th>Phase</th><th>Text</th><th></th></tr>${S.checklist.map(c => clRow(c)).join('')}</table><button class="small" id="clAdd">+ Punkt</button> <button class="primary" id="clSave">Checklisten speichern</button></div>
    ${importCard()}
    <div class="card"><h2>Daten</h2><a href="/api/backup">Backup herunterladen (SQLite)</a> <span class="mute">– regelmäßig sichern, die Datei liegt im Ordner data/.</span></div>`;
  bindImport();
  bindUpdate();
  $('#ciSave').onclick = async () => { try { await api('/settings', { method: 'PUT', body: { checkin_since: $('#ciSince').value } }); S.checkin_since = $('#ciSince').value; toast('gespeichert'); } catch (e) { toast(e.message, true); } };
  $('#clAdd').onclick = () => $('#clt').insertAdjacentHTML('beforeend', clRow({ gewerk_id: S.gewerke[0]?.id, phase: 'start', text: '' }));
  $('#clSave').onclick = async () => { const checklist = [...document.querySelectorAll('#clt tr')].slice(1).map(tr => { const [g, ph, t] = tr.querySelectorAll('select,input'); return { gewerk_id: Number(g.value), phase: ph.value, text: t.value.trim() }; }).filter(c => c.text); await api('/settings', { method: 'PUT', body: { checklist } }); toast('gespeichert'); };
  $('#gwAdd').onclick = () => $('#gwt').insertAdjacentHTML('beforeend', gwRow({ name: '', short: '', rate: 15, lead_min: 30, end_after_last: null, split_min: 450, demand_day: 0, demand_eve: 1, demand_eve_peak: 1, color: '#6b46c1', active: 1 }));
  $('#gwSave').onclick = async () => { const gewerke = [...document.querySelectorAll('#gwt tr')].slice(1).map((tr, i) => { const v = [...tr.querySelectorAll('input,select')].map(x => x.type === 'checkbox' ? (x.checked ? 1 : 0) : x.value); return { id: Number(tr.dataset.id) || undefined, name: v[0], short: v[1], rate: Number(v[2]), lead_min: Number(v[3]), end_after_last: v[4] === '' ? null : Number(v[4]), split_min: v[5] === '' ? null : Number(v[5]), demand_day: Number(v[6]), demand_eve: Number(v[7]), demand_eve_peak: Number(v[8]), color: v[9], active: v[10], sort: i }; }).filter(g => g.name); await api('/settings', { method: 'PUT', body: { gewerke } }); toast('gespeichert'); };
  $('#rSave').onclick = async () => { await api('/settings', { method: 'PUT', body: { season: { start: $('#rS').value, end: $('#rE').value }, rules: { day_cutoff: $('#rCut').value, play_min: Number($('#rPlay').value), after_min: Number($('#rAfter').value), after_min_floor: Number($('#rAfterMin').value), school_after_min: Number($('#rSchoolAfter').value), max_shift_min: Number($('#rMaxShift').value), split_mode: $('#rMode').value, no_school: $('#rNoSchool').value.split(',').map(x => x.trim()).filter(Boolean), minijob_2026: Number($('#rM26').value), minijob_2027: Number($('#rM27').value), max_day_h: Number($('#rMax').value), peak_from: $('#rPf').value, peak_to: $('#rPt').value, peak_days: [...document.querySelectorAll('[data-pd]:checked')].map(c => Number(c.dataset.pd)), swap_mode: $('#rSwap').value, adl_fixed_until: $('#rAdlFix').value || '', exclusive_days: $('#rExcl').value.split(',').map(x => x.trim()).filter(Boolean), free_day: $('#rFree').value === '1' } } }); toast('gespeichert'); };
}
function bindUpdate() {
  const info = $('#upInfo'), btn = $('#upGo');
  api('/update').then(u => {
    if (!info.isConnected) return;
    info.innerHTML = `Installiert: <b>${esc(u.current)}</b><br>` + (u.news.length ? `<b>${u.news.length} neue Änderung${u.news.length > 1 ? 'en' : ''} verfügbar:</b><ul class="up-list">${u.news.map(n => `<li>${esc(n)}</li>`).join('')}</ul>` : u.pending ? 'Neue Version liegt schon im Ordner, ist aber noch nicht gestartet.' : 'Du bist auf dem neuesten Stand.');
  }).catch(e => { if (info.isConnected) info.textContent = e.message; });
  btn.onclick = async () => {
    btn.disabled = true; btn.textContent = 'Wird aktualisiert …';
    try {
      const r = await api('/update', { method: 'POST' });
      if (!r.updated) { toast('Schon auf dem neuesten Stand'); btn.disabled = false; btn.textContent = 'Aktualisieren und neu laden'; return; }
      reloadWhenBack();
    } catch (e) { toast(e.message, true); btn.disabled = false; btn.textContent = 'Aktualisieren und neu laden'; }
  };
}
const gwRow = (g) => `<tr data-id="${g.id || ''}"><td><input value="${esc(g.name)}"></td><td><input value="${esc(g.short)}" style="width:50px"></td><td><input type="number" step="0.5" value="${g.rate}" style="width:65px"></td><td><input type="number" value="${g.lead_min}" style="width:65px"></td><td><input type="number" value="${g.end_after_last ?? ''}" placeholder="Arbeitstag" style="width:85px"></td><td><input type="number" value="${g.split_min ?? ''}" placeholder="450" style="width:70px"></td><td><input type="number" value="${g.demand_day}" style="width:55px"></td><td><input type="number" value="${g.demand_eve}" style="width:55px"></td><td><input type="number" value="${g.demand_eve_peak}" style="width:55px"></td><td><input type="color" value="${g.color}" style="width:45px;padding:2px"></td><td><input type="checkbox" ${g.active ? 'checked' : ''} style="width:auto"></td></tr>`;

// ---------- Einlesen: Personalliste und Excel-Dienstplan ----------
function importCard() {
  return `<div class="card im-card"><h2>Team und Dienstplan einlesen</h2>
    <p class="mute">Erst „Prüfen“ (zeigt nur, was passieren würde), dann „Übernehmen“. Namen bleiben in deiner lokalen Datenbank.</p>
    <h3>Personalliste (Text)</h3><p class="mute">Eine Person pro Zeile, z. B. <i>Max Muster 25h/w ADL</i>, <i>Erika Beispiel 25h/w vorwiegend Kasse/BA</i>, <i>Tom Probe, Schichten sind fix</i>, <i>Lea Muster, kann noch 30h im Dezember. BA/Kasse</i>. Weitere Zeilen werden ignoriert.</p>
    <textarea id="imText" rows="6" placeholder="Name 20h/w Gewerke …"></textarea>
    <div class="row" style="margin-top:6px"><button class="small" id="imTextCheck">Prüfen</button><button class="small primary" id="imTextApply" disabled>Übernehmen</button></div><div id="imTextOut" class="im-out"></div>
    <h3>Excel-Dienstplan (.xlsx)</h3><p class="mute">Liest Personal (Blatt Notizen), Sperrtage (SPERRER) und die Einteilung (Schichtplan; „?“ und leere Namen = offen). Bereits vorhandene Einteilungen werden nicht doppelt angelegt; Plätze richten sich nach den Zeitangaben im Schichtplan.</p>
    <input type="file" id="imFile" accept=".xlsx"><div class="row" style="margin-top:6px"><button class="small" id="imXlCheck">Prüfen</button><button class="small primary" id="imXlApply" disabled>Übernehmen</button></div><div id="imXlOut" class="im-out"></div>
    <h3>Schichtplan aus der Google-Tabelle</h3><p class="mute">Holt die Google-Tabelle „Schichtplan“. Sie wird jede Stunde (gegen xx:37) abgerufen, sofort geht es mit „Schichtplan jetzt abrufen“ im Projekt schichtplan-bijoubijou-feed. <b>Die Tabelle gilt</b>: Übernehmen gleicht den Plan an wie „1:1 übernehmen“ (Einteilungen kommen dazu, ändern sich oder fallen weg). Check-ins, Berichte und gesperrte Monate bleiben.</p>
    <div class="row" style="margin-top:6px"><button class="small" id="imGsCheck">Prüfen</button><button class="small primary" id="imGsApply" disabled>Übernehmen</button></div><div id="imGsOut" class="im-out"></div>
    <h3>Schichtplan 1:1 übernehmen (.xlsx)</h3><p class="mute">Blatt „Schichtplan“ oder erstes Blatt mit „Datum“ und „ADL“ in Zeile 1 (Spalten ADL, Kasse, Einlass/BA Wilhelm und Jakob, ADL/Früh, ADL/2., daneben „Team“). Jede Person bekommt genau die Zeiten aus der Tabelle, Früh-Spalten werden eine eigene Frühschicht. <b>Der Plan im Zeitraum der Datei wird an die Tabelle angeglichen</b>: Einteilungen kommen dazu, ändern sich oder fallen weg. Check-ins, Schichtberichte und Aufgaben bleiben erhalten, gesperrte Monate werden übersprungen. Dort legt die App danach keine Schichten mehr automatisch an. Fehlende Personen werden angelegt.</p>
    <input type="file" id="imExFile" accept=".xlsx"><div class="row" style="margin-top:6px"><button class="small" id="imExCheck">Prüfen</button><button class="small primary" id="imExApply" disabled>Übernehmen</button></div><div id="imExOut" class="im-out"></div>
    <h3>Mitarbeiterliste (.xlsx)</h3><p class="mute">Blatt „Mitarbeiterliste“ (Name, Voller Name, Aufgabenbereiche, Stunden / Vertrag, E-Mail, Handy) und „Sperrtage einzeln“. Setzt das Stundenbudget (<i>20h</i> = pro Woche, Monat = Woche × 4,45; <i>20h+</i> / <i>mehr als</i> = 15 % mehr; <i>max. 60h</i> = pro Monat; <i>offen</i> = bleibt), Verfügbarkeit („nur Dezember“, „ab 13.11.“), Gewerke, vollen Namen und Sperrtage. Meldet Einteilungen an Sperrtagen.</p>
    <input type="file" id="imStFile" accept=".xlsx"><div class="row" style="margin-top:6px"><button class="small" id="imStCheck">Prüfen</button><button class="small primary" id="imStApply" disabled>Übernehmen</button></div><div id="imStOut" class="im-out"></div></div>`;
}
function bindImport() {
  const fileB64 = () => new Promise((ok, no) => { const f = $('#imFile').files[0]; if (!f) return no(new Error('Bitte erst eine Excel-Datei wählen')); const r = new FileReader(); r.onload = () => ok(r.result.split(',')[1]); r.onerror = () => no(new Error('Datei nicht lesbar')); r.readAsDataURL(f); });
  const list = (a) => a.length ? a.join(', ') : '–';
  const run = async (kind, apply) => {
    const out = $(kind === 'text' ? '#imTextOut' : '#imXlOut'), ok = $(kind === 'text' ? '#imTextApply' : '#imXlApply');
    try {
      out.textContent = 'Lese …';
      const r = kind === 'text' ? await api('/import/people', { method: 'POST', body: { text: $('#imText').value, apply } }) : await api('/import/xlsx', { method: 'POST', body: { file: await fileB64(), apply } });
      const un = r.unresolved && Object.keys(r.unresolved).length ? `<div class="over">Nicht zugeordnet: ${esc(Object.entries(r.unresolved).map(([n, c]) => `${n} (${c}×)`).join(', '))}</div>` : '';
      out.innerHTML = (apply ? '<b>Übernommen.</b> ' : '<b>Vorschau:</b> ') + (kind === 'text'
        ? `${r.together?.length ? `Zusammen lassen: ${esc(r.together.map(g => g.join(' + ')).join('; '))}. ` : ''}${r.rules?.adl_fixed_until ? `ADL fix bis ${r.rules.adl_fixed_until}. ` : ''}${r.created.length} neue Personen (${esc(list(r.created.map(x => x.name)))}), ${r.updated.length} aktualisiert (${esc(list(r.updated.map(x => x.name)))}). ${r.rows} Zeilen erkannt.`
        : `Personal: ${r.people.created.length} neu (${esc(list(r.people.created))}), ${r.people.updated.length} aktualisiert. Sperrtage: ${r.blocks} (${r.blockedPeople.length} Personen). Einteilungen: ${r.assignments.added} neu, ${r.assignments.existing} schon vorhanden, ${r.assignments.doppelt} doppelt. Offene Plätze im Schichtplan: ${r.offen}. Neue Schichten: ${r.shiftsCreated}. ${r.konflikte?.length ? `<span class="over">Achtung: ${r.konflikte.length} Einteilungen liegen auf gesperrten Tagen (${esc(r.konflikte.slice(0, 6).map(k => `${k.name} ${k.date.slice(8)}.${k.date.slice(5, 7)}.`).join(', '))}${r.konflikte.length > 6 ? ' …' : ''}).</span>` : 'Keine Einteilung auf gesperrten Tagen.'} ${r.verfuegbar?.length ? `Verfügbarkeit aus „Bewerber“: ${esc(r.verfuegbar.map(v => `${v.name} ab ${v.von.slice(8)}.${v.von.slice(5, 7)}.`).join(', '))}. ` : ''}${r.paarErhalten?.length ? `Paare zusammengehalten (zweite Einlass-Person wechselt auf BA): ${r.paarErhalten.length}. ` : ''}${r.paarVerloren?.length ? `<span class="over">Nicht zusammenzuhalten (kein BA-Platz frei): ${r.paarVerloren.length} (${esc(r.paarVerloren.slice(0, 6).map(k => `${k.name} ${k.date.slice(8)}.${k.date.slice(5, 7)}.`).join(', '))}${r.paarVerloren.length > 6 ? ' …' : ''}).</span> ` : ''}${r.einlassExtra?.length ? `<span class="over">Einlass nur eine Person je Schicht: ${r.einlassExtra.length} zweite Einlass-Einteilungen aus der Excel nicht übernommen (${esc(r.einlassExtra.slice(0, 6).map(k => `${k.name} ${k.date.slice(8)}.${k.date.slice(5, 7)}.`).join(', '))}${r.einlassExtra.length > 6 ? ' …' : ''}).</span>` : ''} Besetzung angepasst bei ${r.demand?.angepasst ?? 0} Schichten, ${r.demand?.ohneBesetzung ?? 0} Schichten ohne Besetzung laut Plan (z. B. Vormittage).`) + un;
      ok.disabled = apply; if (apply) toast(kind === 'text' ? `Übernommen: ${r.created.length} neue Personen, ${r.updated.length} aktualisiert` : `Übernommen: ${r.assignments.added} Einteilungen, ${r.blocks} Sperrtage, ${r.people.created.length} neue Personen`);
    } catch (e) { out.textContent = ''; toast(e.message, true); }
  };
  $('#imTextCheck').onclick = () => run('text', false); $('#imTextApply').onclick = () => run('text', true);
  $('#imXlCheck').onclick = () => run('xlsx', false); $('#imXlApply').onclick = () => run('xlsx', true);
  const exact = async (apply) => {
    const out = $('#imExOut');
    try {
      const f = $('#imExFile').files[0]; if (!f) throw new Error('Bitte erst eine Excel-Datei wählen');
      if (apply && !confirm('Der Plan im Zeitraum der Datei wird an die Tabelle angeglichen (Check-ins und Berichte bleiben). Fortfahren?')) return;
      out.textContent = 'Lese …';
      const file = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.split(',')[1]); r.onerror = () => no(new Error('Datei nicht lesbar')); r.readAsDataURL(f); });
      const r = await api('/import/exact', { method: 'POST', body: { file, apply } });
      out.innerHTML = exactHtml(r, apply);
      $('#imExApply').disabled = apply; if (apply) toast(`Übernommen: ${r.shifts} Schichten, ${r.assignments} Einteilungen`);
    } catch (e) { out.textContent = ''; toast(e.message, true); }
  };
  // Ergebnis von „1:1 übernehmen“ (Excel-Datei oder Google-Tabelle)
  const exactHtml = (r, apply) => {
      const sec = (title, a, bad) => a.length ? `<details ${bad ? 'open' : ''}><summary class="${bad ? 'over' : ''}">${title}: ${a.length}</summary><ul>${a.map(x => `<li>${esc(x)}</li>`).join('')}</ul></details>` : '';
      return `<b>${apply ? 'Übernommen' : 'Vorschau'}:</b> ${fmtD(r.from)} bis ${fmtD(r.to)} · ${r.shifts} Schichten · ${r.assignments} Einteilungen · ${r.replaced} bisherige Schichten angepasst.${r.gesperrt?.length ? ` <span class="over">Gesperrt, nicht angefasst: ${esc(r.gesperrt.join(', '))}.</span>` : ''}<br>
        Personen neu: ${esc(list(r.people.created))}. Zugeordnet: ${esc(list(r.people.matched))}.${r.entfernt?.length ? ` Entfernt (fälschlich aus Spaltenköpfen angelegt): ${esc(r.entfernt.join(', '))}.` : ''}`
        + (r.changes ? sec('Neu eingeteilt', r.changes.neu) + sec('Andere Zeiten', r.changes.zeit) + sec('Fällt weg', r.changes.weg) + sec('Bleibt, weil schon eingecheckt', r.changes.behalten, true) : '')
        + sec('„A/B“ aufgelöst', r.aufgeloest || [])
        + sec('Plätze ohne Namen (unbesetzt)', r.offen, true) + sec('Vorstellung ohne ADL (Beginn bis 45 min danach)', r.ungedeckt, true) + sec('Vorstellungstage ohne Schicht im Plan', r.ohneSchicht, true)
        + sec('Doppelt eingeteilt (Zeiten überschneiden sich)', r.doppelt, true) + sec('Zwei Namen auf einem Platz (beide übernommen)', r.zwei, true) + sec(`Mehr als ${S.rules.max_day_h || 10} h an einem Tag`, r.ueberlang, true)
        + sec(`Weniger als ${S.rules.rest_h || 11} h Ruhezeit`, r.ruhe, true) + sec('Technik / Schulung (keine Person)', r.technik) + sec('Schichten an Tagen ohne Vorstellung im Spielplan', r.ohneVorstellung) + sec('Hinweise', r.notes);
  };
  $('#imExCheck').onclick = () => exact(false); $('#imExApply').onclick = () => exact(true);
  let gsStand = ''; // Stand der Tabelle, den die Vorschau gezeigt hat
  const google = async (apply) => {
    const out = $('#imGsOut');
    try {
      if (apply && !confirm('Der Plan wird an die Google-Tabelle angeglichen (Check-ins und Berichte bleiben). Fortfahren?')) return;
      out.textContent = 'Hole die Google-Tabelle …';
      const r = await api('/import/google', { method: 'POST', body: { apply, stand: gsStand } });
      gsStand = r.stand?.stand || '';
      const st = r.stand?.stand ? `<div class="mute">Stand der Tabelle: ${esc(fmtTs(r.stand.stand))}</div>` : '';
      out.innerHTML = st + exactHtml(r, apply);
      $('#imGsApply').disabled = apply; if (apply) toast(`Übernommen: ${r.shifts} Schichten, ${r.assignments} Einteilungen`);
    } catch (e) { out.textContent = ''; $('#imGsApply').disabled = true; toast(e.message, true); }
  };
  $('#imGsCheck').onclick = () => google(false); $('#imGsApply').onclick = () => google(true);
  const staff = async (apply) => {
    const out = $('#imStOut');
    try {
      const f = $('#imStFile').files[0]; if (!f) throw new Error('Bitte erst eine Excel-Datei wählen');
      out.textContent = 'Lese …';
      const file = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.split(',')[1]); r.onerror = () => no(new Error('Datei nicht lesbar')); r.readAsDataURL(f); });
      const r = await api('/import/staff', { method: 'POST', body: { file, apply } });
      const win = (x) => x.von || x.bis ? ` <span class="mute">verfügbar ${x.von ? 'ab ' + fmtD(x.von) : ''}${x.bis ? ' bis ' + fmtD(x.bis) : ''}</span>` : '';
      const rows = (a) => a.map(x => `<tr><td>${esc(x.name)}</td><td class="mute">${esc(x.text)}</td><td>${x.vorher ? esc(x.vorher) : '<i>neu</i>'}</td><td><b>${esc(x.jetzt)}</b>${win(x)}</td></tr>`).join('');
      const sec = (title, a, bad) => a.length ? `<details ${bad ? 'open' : ''}><summary class="${bad ? 'over' : ''}">${title}: ${a.length}</summary><ul>${a.map(x => `<li>${esc(x)}</li>`).join('')}</ul></details>` : '';
      out.innerHTML = `<b>${apply ? 'Übernommen' : 'Vorschau'}:</b> ${r.updated.length} Personen aktualisiert, ${r.created.length} neu, ${r.blocks} Sperrtage.
        <table style="margin-top:6px"><tr><th>Name</th><th>laut Liste</th><th>bisher</th><th>neu</th></tr>${rows(r.updated)}${rows(r.created)}</table>`
        + sec('Einteilungen an Sperrtagen / außerhalb der Verfügbarkeit', r.konflikte, true) + sec('Stunden noch offen (Budget bleibt)', r.offen) + sec('Voller Name übernommen', r.renamed) + sec('Name in den Sperrtagen nicht gefunden', r.unbekannt, true);
      $('#imStApply').disabled = apply; if (apply) toast(`Übernommen: ${r.updated.length + r.created.length} Personen, ${r.blocks} Sperrtage`);
    } catch (e) { out.textContent = ''; toast(e.message, true); }
  };
  $('#imStCheck').onclick = () => staff(false); $('#imStApply').onclick = () => staff(true);
}

// ---------- Protokoll ----------
async function viewLog(m) {
  const rows = await api('/log'); const reps = await api('/reports');
  m.innerHTML = `<div class="card"><h2>Schichtberichte</h2><table><tr><th>Datum</th><th>Von</th><th>Besucher</th><th>Kasse</th><th>Bericht</th><th>Vorkommnisse</th></tr>${reps.map(r => `<tr><td>${fmtD(r.date)} ${r.kind}</td><td>${esc(r.name)}</td><td>${r.visitors ?? ''}</td><td>${r.cash != null ? r.cash.toFixed(2) + ' €' : ''}</td><td>${esc(r.text)}</td><td class="${r.incidents ? 'over' : ''}">${esc(r.incidents)}</td></tr>`).join('') || '<tr><td colspan="6" class="mute">noch keine</td></tr>'}</table></div>
  <div class="card"><h2>Protokoll</h2><p class="mute">Jede Änderung mit Person und Zeit – Tausch, Freigaben, Einteilungen, Einstellungen.</p><table><tr><th>Zeit</th><th>Wer</th><th>Aktion</th><th>Details</th></tr>${rows.map(l => `<tr><td class="mute">${fmtTs(l.ts)}</td><td>${esc(l.name || 'System')}</td><td>${esc(l.action)}</td><td>${esc(l.detail)}</td></tr>`).join('')}</table></div>`;
}

boot();
