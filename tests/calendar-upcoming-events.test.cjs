const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync('AnalisisCalendario.html', 'utf8');
const start = html.indexOf('        function getUpcomingEvents(');
const end = html.indexOf('        function renderEventList()', start);
assert.ok(start >= 0 && end > start);
const context = {};
vm.runInNewContext(html.slice(start, end) + '\nthis.getUpcomingEvents = getUpcomingEvents;', context);
const events = [
  { start:'2027-03-10', end:'2027-03-10', desc:'marzo' },
  { start:'2026-12-01', end:'2026-12-18', desc:'terminado' },
  { start:'2026-12-17', end:'2026-12-20', desc:'en curso' },
  { start:'2027-02-01', end:'2027-02-03', desc:'febrero' },
  { start:'2026-12-31', end:'2027-01-02', desc:'fin de año' },
  { start:'2026-12-19', desc:'hoy' }
];
test('muestra en orden cronológico los eventos actuales y futuros sin modificar los originales', () => {
  const result = context.getUpcomingEvents(events, '2026', null, '2026-12-19');
  assert.deepEqual(Array.from(result, x => x.desc), ['en curso', 'hoy', 'fin de año']);
  assert.equal(events.length, 6);
  assert.equal(events[0].desc, 'marzo');
});
test('respeta año y mes incluyendo eventos que cruzan el límite', () => {
  assert.deepEqual(Array.from(context.getUpcomingEvents(events, '2027', null, '2026-12-19'), x => x.desc), ['fin de año', 'febrero', 'marzo']);
  assert.deepEqual(Array.from(context.getUpcomingEvents(events, '2027', 1, '2026-12-19'), x => x.desc), ['febrero']);
  assert.equal(context.getUpcomingEvents(events, '2027', 1, '2027-02-04').length, 0);
});
