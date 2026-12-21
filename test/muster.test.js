'use strict';
// Schichtmuster laut Schichtplan Dez. 2026 (muster.js): Früh nur ADL je Hütte, Einlass/BA je Hütte, Teilung in Tag/Abend.
const test = require('node:test');
const assert = require('node:assert/strict');
const { dayParts } = require('../muster.js');

const gws = [{ id: 1, short: 'K', lead_min: 75, end_after_last: 30, split_min: 360 }, { id: 2, short: 'E', lead_min: 60, end_after_last: 105, split_min: 450 },
  { id: 3, short: 'BA', lead_min: 60, end_after_last: 105, split_min: 450 }, { id: 4, short: 'ADL', lead_min: 120, end_after_last: 105, split_min: 450 }];
const rules = { split_mode: 'half', school_after_min: 120 };
const T = (m) => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
const W = (time) => ({ time, audience: 'Wilhelmhütte · Erwachsene' }), J = (time) => ({ time, audience: 'Jacobhütte · Erwachsene' });
const slots = (p, g) => (p.slots[g] || []).map(s => `${T(s[0])}-${T(s[1])}${s[2] ? ' ' + s[2] : ''}`);

test('Schulvormittag: Frühschicht nur ADL, eine je Hütte; ein Stück in der Hütte = bis 11:30, zwei Stücke = bis 13:00 (Entscheidung 21.12.2026)', () => {
  const parts = dayParts([W('09:30'), J('09:30'), J('11:00'), W('16:00'), J('17:00'), W('17:30'), J('19:00'), W('19:30')], gws, rules, true);
  assert.equal(parts[0].school, true);
  assert.deepEqual(Object.keys(parts[0].slots), ['4']);
  assert.deepEqual(slots(parts[0], 4), ['07:30-13:00 Jakob', '08:30-11:30 Wilhelm']);
});

test('Schulvormittag mit 11:00 in beiden Hütten: auch die zweite Früh-ADL bleibt bis 13:00 (Entscheidung 21.12.2026)', () => {
  const parts = dayParts([W('09:30'), J('09:30'), W('11:00'), J('11:00')], gws, rules, true);
  assert.deepEqual(slots(parts[0], 4), ['07:30-13:00 Wilhelm', '08:30-13:00 Jakob']);
});

test('Wochentagabend Jakob 17:00–21:00: Einlass und BA je eine Person durchgehend (Entscheidung 21.12.2026)', () => {
  const parts = dayParts([W('16:00'), J('17:00'), W('17:30'), J('19:00'), W('19:30'), J('21:00')], gws, rules, false);
  const all = (g) => parts.flatMap(p => slots(p, g)).filter(x => x.endsWith('Jakob'));
  assert.deepEqual([all(2), all(3)], [['16:00-22:45 Jakob'], ['16:00-22:45 Jakob']]);
});

test('Wochenende: Vormittagsstück gehört zur Tagschicht, keine Frühschicht', () => {
  const parts = dayParts([W('11:00'), J('13:30'), W('14:00'), J('15:30'), W('16:00'), J('17:00'), W('17:30'), J('19:00'), W('19:30'), J('21:00'), W('21:15')], gws, rules, false);
  assert.equal(parts.length, 2);
  assert.ok(!parts.some(p => p.school));
  assert.equal(T(parts[0].s), '09:00'); // ADL 120 min vor 11:00
});

test('28.12.: Einlass/BA je Hütte, kurze Fenster bleiben in der Schicht, in der sie beginnen', () => {
  const parts = dayParts([W('16:00'), J('17:00'), W('17:30'), J('19:00'), W('19:30'), J('21:00')], gws, rules, false);
  assert.equal(parts.length, 2);
  const [tag, abend] = parts;
  assert.deepEqual([T(tag.s), T(tag.e), T(abend.s), T(abend.e)], ['14:00', '18:30', '18:30', '22:45']); // Schichtzeit = ADL
  assert.deepEqual(slots(tag, 2), ['15:00-21:15 Wilhelm', '16:00-22:45 Jakob']);
  assert.deepEqual(slots(abend, 2), []);
  assert.deepEqual(slots(abend, 4), ['18:30-22:45']);
  assert.equal(slots(abend, 1).length, 1); // Kasse geteilt
});

test('Gastspiel: ADL, Kasse und Einlass, aber keine BA (wie 7.12./14.12.)', () => {
  const G = (time, title, hut) => ({ time, title, audience: `${hut}hütte · Gastspiel` });
  const parts = dayParts([G('19:30', 'Theatersport', 'Wilhelm')], gws, rules, false);
  assert.equal(parts.length, 1);
  assert.deepEqual([slots(parts[0], 4), slots(parts[0], 1), slots(parts[0], 2), slots(parts[0], 3)],
    [['17:30-21:15'], ['18:15-20:00'], ['18:30-21:15 Wilhelm'], []]);
  // Gastspiel nach dem eigenen Programm (18.12. Christmas Carol 22:30): Einlass bleibt bis danach, BA endet mit dem letzten eigenen Stück
  const late = dayParts([W('16:00'), W('17:30'), W('19:30'), G('22:30', 'A Christmas Carol', 'Wilhelm')], gws, rules, false);
  const all = (g) => late.flatMap(p => slots(p, g));
  assert.deepEqual(all(3), ['15:00-21:15 Wilhelm']);
  assert.equal(all(2).at(-1).split('-')[1], '24:15 Wilhelm');
  // Gastspiel nur an der Zielgruppe oder nur am Titel erkannt
  assert.deepEqual(slots(dayParts([{ time: '19:00', title: 'Knack den Fall!', audience: 'Erwachsene' }], gws, rules, false)[0], 3), []);
});

test('Vermietung: niemand von uns, Tag nur mit Vermietung hat keine Schicht', () => {
  const V = (time) => ({ time, title: 'Vermietung', audience: 'Wilhelmhütte · Sonderfall' });
  assert.deepEqual(dayParts([V('16:00'), V('17:00'), V('17:30')], gws, rules, false), []);
  const parts = dayParts([V('16:00'), V('17:00'), V('17:30'), W('19:00')], gws, rules, false); // 31.01.
  assert.equal(parts.length, 1);
  assert.deepEqual([slots(parts[0], 4), slots(parts[0], 3)], [['17:00-20:45'], ['18:00-20:45 Wilhelm']]);
});

test('Hütte fehlt: Uhrzeit entscheidet, gleiche Uhrzeit = zwei Hütten', () => {
  const parts = dayParts([{ time: '17:30' }, { time: '19:00' }, { time: '19:30' }], gws, rules, false);
  assert.deepEqual(slots(parts[0], 3), ['16:30-21:15 Wilhelm', '18:00-20:45 Jakob']);
  const two = dayParts([{ time: '09:30' }, { time: '09:30' }], gws, rules, true);
  assert.equal(two[0].slots[4].length, 2);
});
