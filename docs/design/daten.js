// Gemeinsame Beispieldaten für die drei Design-Entwürfe (erfundene Namen, Stücke aus „Spielplan neu“)
const GW = [
  { s: 'K', n: 'Kasse', c: '#2f6fde' },
  { s: 'E', n: 'Einlass', c: '#1f9d55' },
  { s: 'BA', n: 'Bühnenassistenz', c: '#b7791f' },
  { s: 'ADL', n: 'Abenddienstleitung', c: '#c53030' },
];
// Platz: Name, null = offen, {n, tausch:true} = Tausch angeboten
const TAGE = [
  { d: 'Fr', dt: '18.12.', heute: true,
    stuecke: [['09:30', 'Schneekönigin & Frau Holle'], ['15:30', 'Rotkäppchen & Hase&Igel'], ['19:00', 'Brüderchen & Schneewittchen E'], ['22:30', 'Christmas Carol']],
    schichten: [
      { k: 'Früh', von: '07:30', bis: '11:30', p: { ADL: ['Anna'] } },
      { k: 'Tag', von: '14:15', bis: '18:15', p: { K: ['Ben'], E: ['Carla'], BA: ['Deniz', null], ADL: ['Anna'] } },
      { k: 'Abend', von: '18:15', bis: '23:45', p: { K: ['Emil'], E: [{ n: 'Frida', tausch: true }], BA: ['Gül', 'Hannes'], ADL: ['Ida'] } },
    ] },
  { d: 'Sa', dt: '19.12.',
    stuecke: [['15:30', 'Rumpelstilzchen & Holle'], ['17:00', 'Holle & Rumpelstilzchen'], ['19:30', 'Fischer&sin Fru & Froschkönig']],
    schichten: [
      { k: 'Tag', von: '13:30', bis: '17:45', p: { K: ['Jonas'], E: ['Kim'], BA: ['Lou', 'Deniz'], ADL: ['Ida'] } },
      { k: 'Abend', von: '17:45', bis: '21:15', p: { K: [null], E: ['Carla'], BA: ['Gül', null], ADL: [null] } },
    ] },
  { d: 'So', dt: '20.12.', feiertag: true,
    stuecke: [['11:00', 'Fischer&sin Fru & Holle Kind.'], ['13:30', 'Tapfere Schneiderlein & Rotkäppchen'], ['16:00', '7 Geißlein & Hänsel&Gretel']],
    schichten: [
      { k: 'Tag', von: '09:00', bis: '13:30', p: { K: ['Ben'], E: ['Emil'], BA: ['Hannes', 'Lou'], ADL: ['Anna'] } },
      { k: 'Abend', von: '13:30', bis: '17:45', p: { K: ['Ben'], E: ['Kim'], BA: [null, null], ADL: ['Anna'] } },
    ] },
  { d: 'Mo', dt: '21.12.',
    stuecke: [['09:30', 'Märchen für Kinder'], ['13:30', 'Rotkäppchen & Hase&Igel'], ['17:30', 'Blaubart & Fischer&sin Fru'], ['21:00', 'Schneewittchen E & Holle']],
    schichten: [
      { k: 'Früh', von: '07:30', bis: '11:30', p: { ADL: ['Ida'] } },
      { k: 'Tag', von: '12:15', bis: '17:45', p: { K: ['Jonas'], E: ['Frida'], BA: ['Deniz', 'Gül'], ADL: ['Anna'] } },
      { k: 'Abend', von: '17:45', bis: '23:00', p: { K: ['Emil'], E: ['Carla'], BA: ['Lou', 'Hannes'], ADL: ['Ida'] } },
    ] },
  { d: 'Di', dt: '22.12.',
    stuecke: [['16:00', 'Bremer Stadtmusikanten & Kaiser Trojan'], ['19:30', 'Bremer Stadtmusikanten & Kaiser Trojan']],
    schichten: [
      { k: 'Abend', von: '14:00', bis: '21:15', p: { K: ['Kim'], E: [null], BA: ['Gül', { n: 'Deniz', tausch: true }], ADL: ['Anna'] } },
    ] },
];
// „Mein Plan“ aus Sicht von Carla
const ICH = { name: 'Carla', heute: { tag: 'Fr 18.12.', schicht: 'Tagschicht', gw: 'E', komm: '14:15', ende: '18:15', stuecke: '15:30 Rotkäppchen & Hase&Igel', adl: 'Anna' },
  naechste: [['Sa 19.12.', 'Abend', 'E', '17:45–21:15'], ['Mo 21.12.', 'Abend', 'E', '17:45–23:00'], ['Mi 23.12.', 'Tag', 'K', '12:00–16:00']],
  stunden: { ist: 38.5, budget: 60 } };

const gwOf = (s) => GW.find(g => g.s === s);
const slotName = (x) => (x && typeof x === 'object' ? x.n : x);
const offene = (sch) => Object.values(sch.p).flat().filter(x => x === null).length;
const tausch = (sch) => Object.values(sch.p).flat().filter(x => x && x.tausch).length;
const summe = () => { let o = 0, t = 0; for (const d of TAGE) for (const s of d.schichten) { o += offene(s); t += tausch(s); } return { o, t }; };
const toMin = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
