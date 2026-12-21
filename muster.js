'use strict';
// Schichtmuster eines Tages, abgeleitet aus dem Schichtplan Nov./Dez. 2026 (Schichtplan-3.xlsx):
// - Schulvormittag (Mo–Fr, Stücke vor 12 Uhr, keine Ferien): eigene Frühschicht nur mit ADL, eine ADL je Hütte mit Schulvorstellung.
//   Die ADL der Hütte mit dem spätesten Stück kommt 120 min (ADL-Vorlauf) vor dem ersten Stück, die zweite 60 min vor dem ersten
//   Stück ihrer Hütte. Beide bleiben bis letztes Stück ihrer Hütte + school_after_min (120 min).
// - Nachmittag/Abend: ADL und Kasse für beide Hütten (Fenster vom ersten bis zum letzten Stück des Tages), Einlass und BA je Hütte
//   (Fenster vom ersten bis zum letzten Stück dieser Hütte). Beginn = Stück − Vorlauf, Ende = Stück + „Ende nach letztem Stück“.
// - Ist ein Fenster länger als „Teilen ab“ des Gewerks, wird es in der Mitte (auf 15 min) in Tag- und Abendschicht geteilt.
//   Kürzere Fenster kommen in die Schicht, in der sie beginnen (Übergabe = Mitte des ADL-Fensters).
// - Gastspiele (Theatersport, Knack den Fall, Christmas Carol …) bringen ihre eigene Bühnencrew mit: ADL, Kasse und Einlass planen sie
//   mit ein, die BA nicht. Vermietungen besetzen wir gar nicht (wie im Dezember 2026).
// Ergebnis je Schicht: { s, e (= Zeit der ADL), win: { gewerk_id: [Beginn, Ende] }, slots: { gewerk_id: [[Beginn, Ende, Hütte], …] }, school }
// (Minuten ab 0 Uhr, Ende kann über 1440 liegen). slots = ein Eintrag je Platz, Besetzung = Anzahl der Plätze.

const PER_HUT = new Set(['E', 'BA']); // Gewerke, die je Hütte planen
const NO_GAST = new Set(['BA']); // Gewerke, die bei Gastspielen nicht gebraucht werden
const GAST_TITLE = /Theatersport|Knack den Fall|Stand ?Up|Shakesp|Christmas Carol/i;
const isGast = (p) => /Gastspiel/i.test(p.audience || '') || GAST_TITLE.test(p.title || '');
const isFree = (p) => /Vermietung/i.test(`${p.title || ''} ${p.audience || ''}`); // Vorstellung ohne eigenes Personal
const HUT_NAME = { W: 'Wilhelm', J: 'Jakob' };
// Übliche Anfangszeiten je Hütte (aus „Spielplan neu“), falls die Hütte beim Stück nicht angegeben ist
const TIME_HUT = { '11:00': 'W', '14:00': 'W', '16:00': 'W', '17:30': 'W', '19:30': 'W', '21:15': 'W', '13:30': 'J', '15:30': 'J', '17:00': 'J', '19:00': 'J', '21:00': 'J' };
const toMin = (t) => { const [h, m] = String(t).split(':').map(Number); return h * 60 + m; };
const r15 = (m) => Math.round(m / 15) * 15;

// Hütte je Stück: aus der Zielgruppe („Jacobhütte · Erwachsene“), sonst nach Uhrzeit; zwei Stücke zur selben Zeit = zwei Hütten
function withHuts(perfs) {
  const out = perfs.map(p => ({ ...p, m: toMin(p.time), hut: /jac?k?ob/i.test(p.audience || '') ? 'J' : /wil+helm/i.test(p.audience || '') ? 'W' : null })).sort((a, b) => a.m - b.m);
  for (const p of out) {
    if (p.hut) continue;
    const same = out.filter(q => q !== p && q.m === p.m && q.hut).map(q => q.hut);
    p.hut = same.length ? (same.includes('W') ? 'J' : 'W') : TIME_HUT[p.time] || 'W';
  }
  return out;
}

function dayParts(perfs, gws, rules, schoolDay) {
  const ps = withHuts(perfs).filter(p => !isFree(p)); if (!ps.length) return [];
  const adl = gws.find(g => g.short.toUpperCase() === 'ADL');
  const school = adl && schoolDay ? ps.filter(p => p.m < 12 * 60) : [];
  const main = ps.filter(p => !school.includes(p));
  const afterDefault = (rules.play_min ?? 60) + Math.max(rules.after_min ?? 90, rules.after_min_floor ?? 0);
  const endAfter = (g) => g.end_after_last ?? afterDefault;
  const byHut = (list) => ['W', 'J'].map(h => [h, list.filter(p => p.hut === h)]).filter(([, l]) => l.length);
  const parts = [];
  if (school.length) {
    const huts = byHut(school).sort((a, b) => b[1][b[1].length - 1].m - a[1][a[1].length - 1].m || a[1][0].m - b[1][0].m);
    const after = rules.school_after_min ?? 120, second = rules.school_second_lead_min ?? 60;
    const slots = huts.map(([h, l], i) => [i === 0 ? school[0].m - (adl.lead_min || 0) : l[0].m - second, l[l.length - 1].m + after, HUT_NAME[h]]);
    parts.push({ school: true, slots: { [adl.id]: slots } });
  }
  if (main.length) {
    // Fenster je Gewerk (und je Hütte bei Einlass/BA)
    const wins = [];
    for (const g of gws) {
      const list = NO_GAST.has(g.short.toUpperCase()) ? main.filter(p => !isGast(p)) : main;
      if (!list.length) continue;
      const groups = PER_HUT.has(g.short.toUpperCase()) ? byHut(list) : [[null, list]];
      for (const [h, l] of groups) { const w = [l[0].m - (g.lead_min || 0), l[l.length - 1].m + endAfter(g)]; if (w[1] > w[0]) wins.push({ g, w, hut: h ? HUT_NAME[h] : '' }); }
    }
    const long = (x) => rules.split_mode !== 'off' && x.w[1] - x.w[0] > (x.g.split_min || 450);
    if (!wins.some(long)) parts.push({ slots: collect(wins.map(x => [x.g, x.w, x.hut])) });
    else {
      const aw = wins.find(x => adl && x.g.id === adl.id), all = wins.map(x => x.w);
      const handover = r15(aw ? (aw.w[0] + aw.w[1]) / 2 : (Math.min(...all.map(w => w[0])) + Math.max(...all.map(w => w[1]))) / 2);
      const a = [], b = [];
      for (const x of wins) {
        if (long(x)) { const mid = r15((x.w[0] + x.w[1]) / 2); a.push([x.g, [x.w[0], mid], x.hut]); b.push([x.g, [mid, x.w[1]], x.hut]); }
        else (x.w[0] < handover ? a : b).push([x.g, x.w, x.hut]);
      }
      parts.push({ slots: collect(a) }, { slots: collect(b) });
    }
  }
  for (const p of parts) {
    p.win = {};
    for (const [gid, sl] of Object.entries(p.slots)) p.win[gid] = [Math.min(...sl.map(s => s[0])), Math.max(...sl.map(s => s[1]))];
    const ws = adl && p.win[adl.id] ? [p.win[adl.id]] : Object.values(p.win); // Schichtzeit = Zeit der ADL (wie im Schichtplan)
    p.s = Math.min(...ws.map(w => w[0])); p.e = Math.max(...ws.map(w => w[1]));
  }
  return parts.filter(p => Object.keys(p.win).length);
}
function collect(list) { const o = {}; for (const [g, w, hut] of list) (o[g.id] ||= []).push([w[0], w[1], hut]); return o; }

module.exports = { dayParts, withHuts, PER_HUT, toMin, GAST_TITLE, isGast, isFree };
