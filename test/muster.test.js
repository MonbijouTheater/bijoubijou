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

test('Schulvormittag: Frühschicht nur ADL, eine je Hütte (07:30 und 08:30)', () => {
  const parts = dayParts([W('09:30'), J('09:30'), J('11:00'), W('16:00'), J('17:00'), W('17:30'), J('19:00'), W('19:30')], gws, rules, true);
  assert.equal(parts[0].school, true);
  assert.deepEqual(Object.keys(parts[0].slots), ['4']);
  assert.deepEqual(slots(parts[0], 4), ['07:30-13:00 Jakob', '08:30-11:30 Wilhelm']);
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

test('Hütte fehlt: Uhrzeit entscheidet, gleiche Uhrzeit = zwei Hütten', () => {
  const parts = dayParts([{ time: '17:30' }, { time: '19:00' }, { time: '19:30' }], gws, rules, false);
  assert.deepEqual(slots(parts[0], 3), ['16:30-21:15 Wilhelm', '18:00-20:45 Jakob']);
  const two = dayParts([{ time: '09:30' }, { time: '09:30' }], gws, rules, true);
  assert.equal(two[0].slots[4].length, 2);
});
