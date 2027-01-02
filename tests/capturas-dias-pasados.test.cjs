const test = require('node:test');
const assert = require('node:assert/strict');
const KEY = 'daily_otb_snapshots_v1';
const memory = {};
let writes = 0;
global.CapaStorage = { getItem: key => memory[key] || null, setItem: (key, value) => { writes++; memory[key] = value; } };
const pricing = require('../js/pricing-intelligence.js');
const at = new Date('2027-03-10T10:00:00Z');

for (const hotel of ['Guadiana', 'Cumbria']) {
    test(`${hotel}: solo se guardan capturas hasta el día siguiente a la estancia`, () => {
        delete memory[KEY];
        pricing.captureBatchSnapshots(hotel, {
            '2027-01-05': { rooms: 10 }, '2027-03-08': { rooms: 11 }, '2027-03-09': { rooms: 12 },
            '2027-03-10': { rooms: 13 }, '2027-06-01': { rooms: 14 }, '2027-03-07': { price: 70, priceOnly: true }
        }, at);
        assert.deepEqual(Object.keys(JSON.parse(memory[KEY])[hotel]).sort(), ['2027-03-09', '2027-03-10', '2027-06-01']);
    });

    test(`${hotel}: una carga con solo días pasados no escribe ni altera las capturas existentes`, () => {
        memory[KEY] = JSON.stringify({ Guadiana: {}, Cumbria: {}, [hotel]: { '2027-01-05': [{ d: '2027-02-20', r: 9 }, { d: '2027-03-10', r: 9 }] } });
        const before = memory[KEY];
        writes = 0;
        pricing.captureBatchSnapshots(hotel, { '2027-01-05': { rooms: 10 } }, at);
        assert.equal(writes, 0);
        assert.equal(memory[KEY], before);
        pricing.captureBatchSnapshots(hotel, { '2027-01-05': { rooms: 10 }, '2027-04-01': { rooms: 5 } }, at);
        assert.deepEqual(JSON.parse(memory[KEY])[hotel]['2027-01-05'], JSON.parse(before)[hotel]['2027-01-05']);
    });

    test(`${hotel}: el histórico recuperado de antes de la estancia se sigue guardando y el pick-up futuro funciona`, () => {
        delete memory[KEY];
        pricing.captureBatchSnapshots(hotel, { '2027-01-05': { rooms: 7 }, '2027-04-01': { rooms: 20 } }, new Date('2026-12-30T10:00:00Z'));
        pricing.captureBatchSnapshots(hotel, { '2027-04-01': { rooms: 22 } }, new Date('2027-03-03T10:00:00Z'));
        assert.equal(JSON.parse(memory[KEY])[hotel]['2027-01-05'][0].r, 7);
        assert.equal(pricing.calculateDailyPickup(hotel, '2027-04-01', { rooms: 27 }, at).d7.diffRooms, 5);
    });
}
