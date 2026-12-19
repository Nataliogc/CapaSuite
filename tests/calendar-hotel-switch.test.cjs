const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync('AnalisisCalendario.html', 'utf8');
function extract(start, end) {
  const from = html.indexOf(start), to = html.indexOf(end, from);
  assert.ok(from >= 0 && to > from);
  return html.slice(from, to);
}
test('al cambiar hotel actualiza calendario e indicadores y conserva el mes seleccionado', () => {
  const selector = { value: 'Guadiana' }, calls = [];
  const ctx = { document: { getElementById: () => selector },
    enrichRevenueData: () => calls.push('data'), renderCalendar: () => calls.push('calendar'),
    renderInsights: () => calls.push('insights'), renderEventList: () => calls.push('events') };
  vm.createContext(ctx);
  vm.runInContext('let calendarReady = true; let calendarHotel = "Guadiana"; let selectedMonth = 3;\n' +
    extract('        function refreshCalendarHotel(hotel)', "        window.addEventListener('hotel-changed'") +
    '\nthis.changeHotel = refreshCalendarHotel; this.getMonth = () => selectedMonth;', ctx);
  ctx.changeHotel('Cumbria');
  assert.equal(selector.value, 'Cumbria');
  assert.deepEqual(calls, ['data', 'calendar', 'insights', 'events']);
  assert.equal(ctx.getMonth(), 3);
  ctx.changeHotel('Cumbria');
  assert.equal(calls.length, 4);
  ctx.changeHotel('Guadiana');
  assert.equal(selector.value, 'Guadiana');
  assert.equal(calls.length, 8);
});
test('la tarifa corresponde al hotel seleccionado y no se sustituye por ADR', () => {
  const ctx = { filterPriceOutliers: values => ({ kept: values }) };
  vm.createContext(ctx);
  vm.runInContext(extract('        function getDayPriceMetrics(', '        function loadAllData()') + '\nthis.metrics = getDayPriceMetrics;', ctx);
  const data = { hotels: { Guadiana: { price: 80 }, Cumbria: { price: 60 } }, occupancyData: { Cumbria: { adr: 95 } } };
  assert.equal(ctx.metrics('2027-01-01', data, 'Guadiana').hotelPrice, 80);
  assert.equal(ctx.metrics('2027-01-01', data, 'Cumbria').hotelPrice, 60);
  data.hotels.Cumbria.price = 0;
  assert.equal(ctx.metrics('2027-01-01', data, 'Cumbria').hotelPrice, 0);
});

test('la alerta de disponibilidad usa el estado explícito del hotel elegido', () => {
  const ctx = { filterPriceOutliers: values => ({ kept: values }) };
  vm.createContext(ctx);
  vm.runInContext(extract('        function getDayPriceMetrics(', '        function loadAllData()') + '\nthis.metrics = getDayPriceMetrics;', ctx);
  const data = { hotels: { Guadiana: { price: 0, sold: true }, Cumbria: { price: 60, sold: false } } };
  assert.equal(ctx.metrics('2027-01-01', data, 'Guadiana').hotelClosed, true);
  assert.equal(ctx.metrics('2027-01-01', data, 'Cumbria').hotelClosed, false);
  data.hotels.Guadiana = { price: 0 };
  assert.equal(ctx.metrics('2027-01-01', data, 'Guadiana').hotelClosed, false);
  data.hotels.Guadiana = { price: 0, status: 'minStay' };
  assert.equal(ctx.metrics('2027-01-01', data, 'Guadiana').hotelClosed, false);
  assert.match(html, /SIN DISPONIBILIDAD EN LA CAPTURA/);
  assert.match(html, /is-channel-closed/);
});
