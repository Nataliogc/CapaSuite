const test = require('node:test');
const assert = require('node:assert/strict');
const memory = {};
global.CapaStorage = { getItem: key => memory[key] || null, setItem: (key, value) => { memory[key] = value; } };
const records = [
  { hotel: 'Cumbria', status: 'committed', mode: 'forecast', capturedAt: '2026-12-16T12:00:00Z', observation: { days: { '2026-12-19': { rooms: 20 } } } },
  { hotel: 'Cumbria', status: 'committed', mode: 'actual', capturedAt: '2026-12-16T13:00:00Z', observation: { days: { '2026-12-19': { rooms: 0 } } } },
  { hotel: 'Cumbria', status: 'failed', mode: 'forecast', capturedAt: '2026-12-16T14:00:00Z', observation: { days: { '2026-12-19': { rooms: 1 } } } },
];
global.CapaRevenueHistory = { list: async hotel => records.filter(r => r.hotel === hotel) };
const pricing = require('../js/pricing-intelligence.js');
test('la recuperación usa la previsión confirmada de hace tres días y descarta producción y cargas fallidas', async () => {
  await pricing.syncSnapshotsFromHistory(true);
  const snapshots = pricing.getSnapshotsDB().Cumbria['2026-12-19'];
  assert.equal(snapshots.length, 1);
  assert.equal(snapshots[0].rooms, 20);
  const result = pricing.calculateDailyPickup('Cumbria', '2026-12-19', { rooms: 27 }, new Date('2026-12-19T13:00:00Z'));
  assert.equal(result.d3.diffRooms, 7);
  assert.equal(result.d3.baselineDate, '2026-12-16');
});
test('una captura fuera del periodo no se presenta como pickup de tres días', () => {
  const result = pricing.calculateDailyPickup('Cumbria', '2026-12-19', { rooms: 27 }, new Date('2026-12-22T13:00:00Z'));
  assert.equal(result.d3.available, false);
});
