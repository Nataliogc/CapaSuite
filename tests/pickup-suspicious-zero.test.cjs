const test = require('node:test');
const assert = require('node:assert/strict');
const memory = {};
global.CapaStorage = { getItem: key => memory[key] || null, setItem: (key, value) => { memory[key] = value; } };
const pricing = require('../js/pricing-intelligence.js');
test('una captura cero entre ocupaciones positivas no produce una subida ficticia ni altera el histórico', () => {
    const date = '2026-12-19';
    pricing.captureBatchSnapshots('Cumbria', { [date]: { rooms: 17 } }, new Date('2026-12-14T12:00:00'));
    pricing.captureBatchSnapshots('Cumbria', { [date]: { rooms: 0, price: 69 } }, new Date('2026-12-18T12:00:00'));
    const result = pricing.calculateDailyPickup('Cumbria', date, { rooms: 27, otbChange: 27 }, new Date('2026-12-19T12:00:00'));
    assert.equal(result.h24h.available, false);
    assert.equal(result.h24h.status, 'NEEDS_REVIEW');
    assert.equal(result.h24h.baselineDate, '2026-12-18');
    const snaps = pricing.getSnapshotsDB().Cumbria[date];
    const displayed = pricing.markQuestionableZeroSnapshots(snaps, 27);
    assert.equal(displayed[1].rooms, null);
    assert.equal(displayed[1].questionableRooms, true);
    assert.equal(snaps[1].rooms, 0);
});
test('una referencia cero sin una observación anterior positiva se conserva', () => {
    const displayed = pricing.markQuestionableZeroSnapshots([{ rooms: 0 }, { rooms: 5 }], 5);
    assert.equal(displayed[0].rooms, 0);
});
