// Guardados que no deben volver a subir (ni hacer descargar) módulos grandes sin necesidad.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const html = fs.readFileSync(path.join(__dirname, '../AnalisisCompetencia.html'), 'utf8').replace(/\r\n/g, '\n');
const slice = (from, to) => {
    const start = html.indexOf(from), end = html.indexOf(to, start);
    assert.ok(start >= 0 && end > start, from);
    return html.slice(start, end);
};
const ISO = '2027-03-10';

function setup({ hotel = 'Guadiana', day, cupos, saved } = {}) {
    const storage = {
        hotel_manager_db_v2: JSON.stringify({ [hotel]: { 2027: { daily_otb: day === undefined ? {} : { [ISO]: day } } } }),
        manual_cupos_v1: JSON.stringify(cupos ? { [hotel]: { [ISO]: cupos } } : {})
    };
    if (saved) storage.revenue_data_v2 = JSON.stringify(saved);
    const writes = [];
    const fields = {};
    const context = vm.createContext({
        console: { log() {}, warn() {}, error(...a) { throw new Error(a.join(' ')); } },
        CapaStorage: { isAvailable: true, getItem: k => storage[k] ?? null, setItem: (k, v) => { writes.push(k); storage[k] = v; } },
        document: { getElementById: id => (fields[id] ||= { value: '', checked: false }) },
        window: {}, alert() {}, closeCuposModal() {}, renderAll() {}, updateOutdatedStatus() {}, getLiteData: () => ({})
    });
    vm.runInContext(slice('        let _memManualCuposRaw', '        function openCuposModal'), context);
    vm.runInContext(slice('        function saveCuposModal()', '        // Run on load'), context);
    vm.runInContext(slice('        const sinCalculos', '        function getLiteData'), context);
    vm.runInContext(`currentCuposModalContext = { hotelName: '${hotel}', dateISO: '${ISO}', baseRooms: 20 }`, context);
    return {
        context, storage, writes,
        master: () => JSON.parse(storage.hotel_manager_db_v2)[hotel][2027].daily_otb[ISO],
        manual: () => JSON.parse(storage.manual_cupos_v1)[hotel]?.[ISO],
        save(cuposVal, soldOut = false, note = '') {
            Object.assign(context.document.getElementById('cuposInput'), { value: String(cuposVal) });
            context.document.getElementById('cuposZeroAvailable').checked = soldOut;
            context.document.getElementById('cuposNoteInput').value = note;
            writes.length = 0;
            vm.runInContext('saveCuposModal()', context);
        },
        remove() { writes.length = 0; vm.runInContext('removeCurrentCupos()', context); },
        run: code => vm.runInContext(code, context)
    };
}

for (const hotel of ['Guadiana', 'Cumbria']) {
    test(`${hotel}: guardar o cambiar un cupo no reescribe la producción`, () => {
        const s = setup({ hotel, day: { rooms: 20, revenue: 900 } });
        s.save(5);
        assert.deepEqual(s.writes, ['manual_cupos_v1']);
        s.save(8, false, 'grupo');
        assert.deepEqual(s.writes, ['manual_cupos_v1']);
        assert.equal(s.manual().cupos, 8);
        s.remove();
        assert.deepEqual(s.writes, ['manual_cupos_v1']);
        assert.equal(s.manual(), undefined);
    });

    test(`${hotel}: la marca de completo sigue llegando a la producción (la usa Nexus Grupos)`, () => {
        const s = setup({ hotel, day: { rooms: 20, revenue: 900 } });
        s.save(5, true);
        assert.ok(s.writes.includes('hotel_manager_db_v2'));
        assert.equal(s.master().isSoldOut, true);
        assert.equal(s.master().rooms, 20);
        s.save(6, true);
        assert.deepEqual(s.writes, ['manual_cupos_v1']);
        s.save(6, false);
        assert.equal(s.master().isSoldOut, false);
    });
}

test('al quitar un cupo antiguo no reaparece la copia guardada en la producción', () => {
    for (const action of ['remove', 'save']) {
        const s = setup({ day: { rooms: 20, revenue: 900, cupos: 5, isSoldOut: true, cuposNote: 'x' }, cupos: { cupos: 5, isSoldOut: true, note: 'x' } });
        action === 'remove' ? s.remove() : s.save(0);
        assert.deepEqual(s.master(), { rooms: 20, revenue: 900 });
        assert.equal(s.manual(), undefined);
    }
});

test('un cupo en un día sin previsión crea el día para que lo muestren Calendario y Grupos', () => {
    const s = setup();
    s.save(5);
    assert.deepEqual(s.master(), { rooms: 20, revenue: 0 });
});

test('competencia: la hora de guardado no cuenta como cambio, un precio sí', () => {
    const data = [{ dateISO: ISO, hotels: { Guadiana: { price: 80, _yieldInfo: { a: 1 } } } }];
    const saved = { data, competitors: ['A'], months: ['m'], activeHotel: 'Guadiana', lastUpdate: '2027-01-01T10:00:00Z', savedAt: 'antes' };
    const s = setup({ saved });
    s.context.updateOutdatedStatus = () => {};
    s.run(`var processedData = ${JSON.stringify(data)}, competitorsList = ['A'], distinctMonths = ['m'], activeHotel = 'Guadiana';`);
    s.writes.length = 0;
    s.run('saveData()');
    assert.ok(!s.writes.includes('revenue_data_v2'));
    s.run('processedData[0].hotels.Guadiana.price = 81; saveData()');
    assert.ok(s.writes.includes('revenue_data_v2'));
    assert.equal(JSON.parse(s.storage.revenue_data_v2).data[0].hotels.Guadiana.price, 81);
    s.writes.length = 0;
    s.run("window.__capaFreshImport = '2027-01-02T10:00:00Z'; saveData()");
    assert.ok(s.writes.includes('revenue_data_v2'), 'una captura nueva se guarda aunque los precios coincidan');
});
