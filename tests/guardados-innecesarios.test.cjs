// Abrir una pantalla no debe guardar ni subir nada si los datos no han cambiado.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

function loadPricing(initial) {
    const store = new Map(Object.entries(initial).map(([k, v]) => [k, JSON.stringify(v)]));
    const writes = [];
    const storage = {
        getItem: k => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => { writes.push(k); store.set(k, String(v)); }
    };
    const mod = { exports: {} };
    new Function('module', 'CapaStorage', 'window', 'localStorage', 'globalThis', source('js/pricing-intelligence.js'))(mod, storage, undefined, undefined, {});
    return { api: mod.exports, store, writes };
}

const iso = days => new Date(Date.now() + days * 864e5).toISOString().slice(0, 10);

for (const hotel of ['Guadiana', 'Cumbria']) {
    test(`${hotel}: reconstruir capturas con orígenes que discrepan guarda una vez y luego ninguna`, async () => {
        const day = iso(10), captured = iso(-1);
        const { api, store, writes } = loadPricing({
            hotel_manager_db_v2: { [hotel]: { [day.slice(0, 4)]: { lastOtbDate: captured, daily_otb: { [day]: { rooms: 30, revenue: 2100 } } } } },
            segment_forecast_v2: { [hotel]: { updatedAt: captured, segment: { Directo: { days: { [day]: { rooms: 29, accommodation: 2050 } } } } } }
        });
        await api.syncSnapshotsFromHistory(true);
        assert.deepEqual(writes, ['daily_otb_snapshots_v1']);
        assert.equal(JSON.parse(store.get('daily_otb_snapshots_v1'))[hotel][day].at(-1).r, 29);
        await api.syncSnapshotsFromHistory(true);
        assert.equal(writes.length, 1);
    });

    test(`${hotel}: el presupuesto guardado se actualiza en cuanto cambian los datos`, () => {
        const budget = rev => ({ [hotel]: { custom_budget_2027: { rev: new Array(12).fill(rev), adr: new Array(12).fill(70) } } });
        const { api, store } = loadPricing({ hotel_manager_db_v2: budget(50000) });
        assert.equal(api.getMonthlyBudget(hotel, 2027, 3).targetRev, 50000);
        store.set('hotel_manager_db_v2', JSON.stringify(budget(61000)));
        assert.equal(api.getMonthlyBudget(hotel, 2027, 3).targetRev, 61000);
        store.delete('hotel_manager_db_v2');
        assert.equal(api.getMonthlyBudget(hotel, 2027, 3).isCustom, false);
    });
}

test('un cambio pendiente que la nube ya tiene igual no se vuelve a subir', () => {
    const code = source('js/firebase-auth.js').match(/function resumeUnsaved[\s\S]*?\n\}/)[0];
    const run = (remoteHash, remoteTime) => {
        const pending = new Map();
        new Function('readUnsaved', 'isSyncedKey', 'pendingChanges', 'CapaStorage', 'syncHash', 'syncFields', 'validRemoteHash', 'forgetSaved',
            `${code}; resumeUnsaved('u', { otb: ${remoteTime} });`)(
            () => ({ k: { t: 1, h: 'local' } }), () => true, pending, { getItem: () => 'x' }, () => 'local', { k: 'otb' }, () => remoteHash, () => {});
        return pending.size;
    };
    assert.equal(run('local', 1), 0, 'idéntico: no se sube');
    assert.equal(run('otro', 1), 1, 'cambio real sin subir: se conserva');
    assert.equal(run(null, 1), 1, 'sin huella: se conserva');
    assert.equal(run('otro', 2), 0, 'otro equipo guardó después: manda la nube');
});
