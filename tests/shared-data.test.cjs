const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const fflate = require('../js/fflate.js');
const KEY = 'hotel_manager_db_v2';
const OWNER = '5ffhCoH1RDN1gvnLdosfPAxfCcx2', OSCAR = 'FM2UkWt3tWatT33Xw6zjIrml5Pf1';

// Base de datos simulada que aplica las mismas reglas que se publican en Firebase.
function setup({ uid = OSCAR, access, local, previous = uid, rules = true, session = {}, locks } = {}) {
    const tree = {
        users: {
            [OWNER]: { hotelData: '{"dia":"20-12"}', _fieldSync: { lastSync: 5, hotelData: 5 } },
            [OSCAR]: { hotelData: '{"dia":"24-11"}', _fieldSync: { lastSync: 1, hotelData: 1 } }
        }
    };
    if (access) tree.team_access = { [OSCAR]: access };
    let replaced = null;
    if (locks) tree.users[OWNER]._fieldSync._locks = { hotelData: locks };
    const writes = [], alerts = [], ls = {}, storage = {};
    if (local) { storage[KEY] = local; storage.cloud_account_uid = previous; }
    const get = p => p.reduce((n, k) => n == null ? null : n[k] ?? null, tree);
    const allowed = (p, write) => {
        const mine = tree.team_access?.[uid];
        if (p[0] === 'users') return p[1] === uid || (rules && p[1] === OWNER && mine?.active === true && (!write || mine.role === 'Administrador'));
        if (p[0] === 'team_access' && rules) return uid === OWNER || (!write && p[1] === uid);
        return rules && uid === OWNER;
    };
    const check = (p, w) => { if (!allowed(p, w)) throw Object.assign(Error('permission_denied'), { code: 'PERMISSION_DENIED' }); };
    const put = (p, v) => { check(p, true); writes.push(p.join('/')); let n = tree; for (const k of p.slice(0, -1)) n = n[k] ??= {}; n[p.at(-1)] = v; };
    const ref = path => {
        const p = path.split('/');
        return {
            async once() { check(p); const v = structuredClone(get(p)); return { val: () => v }; },
            async set(v) { put(p, v); },
            async update(o) { for (const [k, v] of Object.entries(o)) put([...p, ...k.split('/')], v); },
            async transaction(fn) { const v = fn(structuredClone(get(p))); if (v === undefined) return { committed: false }; put(p, v); return { committed: true, snapshot: { val: () => v } }; },
            on() {}, off() {}
        };
    };
    const database = () => ({ ref }); database.ServerValue = { TIMESTAMP: 9 };
    let signedOut = false, onAuth;
    const auth = { currentUser: { uid, email: 'x@y.z' }, onAuthStateChanged: cb => { onAuth = cb; }, signOut: async () => { signedOut = true; } };
    const lsApi = { getItem: k => ls[k] ?? null, setItem: (k, v) => { ls[k] = String(v); }, removeItem: k => { delete ls[k]; } };
    const context = vm.createContext({
        console: { log() {}, warn() {}, error() {} },
        firebase: { apps: [1], database, auth: () => auth }, localStorage: lsApi,
        String, Uint8Array,
        window: { fflate, location: { hostname: 'example.com', pathname: '/x.html', replace: u => { replaced = u; } }, addEventListener() {}, dispatchEvent() {} },
        document: { getElementById: () => null }, CustomEvent: function () {},
        sessionStorage: { getItem: k => session[k] ?? null, setItem: (k, v) => { session[k] = String(v); }, removeItem: k => { delete session[k]; } },
        CapaStorage: { getItem: k => storage[k] ?? null, setItem: (k, v) => { storage[k] = v; }, removeItem: k => { delete storage[k]; } },
        setTimeout: () => 1, clearTimeout() {}, alert: m => alerts.push(m), btoa, atob, escape, unescape
    });
    vm.runInContext(fs.readFileSync('js/firebase-auth.js', 'utf8'), context);
    return { run: c => vm.runInContext(c, context), storage, tree, writes, alerts, ls, context, signedOut: () => signedOut, replaced: () => replaced,
        login: async (path = '/x.html') => { context.window.location.pathname = path; const r = context.checkAuth(); await onAuth(auth.currentUser); return r; } };
}
const dia = s => JSON.parse(s.storage[KEY]).dia;

test('Oscar (Dirección) ve los datos de Natalio en lugar de su copia antigua', async () => {
    const s = setup({ access: { active: true, role: 'Dirección' }, local: '{"dia":"24-11"}' });
    await s.login();
    assert.equal(dia(s), '20-12');
    assert.equal(s.run('isReadOnlyUser()'), true);
    assert.equal(s.storage['cloud_account_backup_' + OSCAR], undefined);
});
test('un usuario de solo lectura no escribe ni en local ni en la nube', async () => {
    const s = setup({ access: { active: true, role: 'Comercial' }, local: '{"dia":"24-11"}' });
    await s.login();
    s.context.CapaStorage.setItem(KEY, '{"dia":"mal"}');
    s.context.CapaStorage.setItem('manual_cupos_v1', '{"a":1}');
    await s.run('uploadToCloud()'); await s.run('window.forceCloudUpload()');
    assert.equal(dia(s), '20-12'); assert.deepEqual(s.writes, []); assert.match(s.alerts[0], /solo lectura/);
});
test('un Administrador del equipo modifica los datos compartidos', async () => {
    const s = setup({ access: { active: true, role: 'Administrador' } });
    await s.login();
    s.context.CapaStorage.setItem(KEY, '{"dia":"21-12"}');
    await s.run('uploadToCloud()');
    assert.equal(JSON.parse(s.tree.users[OWNER].hotelData).dia, '21-12');
    assert.equal(JSON.parse(s.tree.users[OSCAR].hotelData).dia, '24-11');
});
test('un usuario revocado no entra', async () => {
    const s = setup({ access: { active: false, role: 'Dirección' } });
    await s.login();
    assert.equal(s.signedOut(), true); assert.equal(s.storage[KEY], undefined);
});
test('sin las reglas nuevas todo sigue como antes', async () => {
    const s = setup({ rules: false, local: '{"dia":"24-11"}' });
    await s.login();
    assert.equal(dia(s), '24-11'); assert.equal(s.run('isReadOnlyUser()'), false);
});
test('Natalio crea las fichas una vez, sin pisar las existentes y sin guardar claves', async () => {
    const s = setup({ uid: OWNER });
    await s.login(); await new Promise(r => setImmediate(r));
    assert.equal(s.tree.team_access[OSCAR].role, 'Dirección'); assert.equal(s.run('isReadOnlyUser()'), false);
    await s.run("saveSystemUsers(getLocalSystemUsers().map(u => ({ ...u, pass: 'x', revoked: u.name === 'Oscar' })))");
    assert.equal(s.tree.team_access[OSCAR].active, false);
    assert.doesNotMatch(JSON.stringify(s.tree.system_users), /pass/);
    const t = setup({ uid: OWNER, access: { active: false, role: 'Comercial' } });
    await t.login(); await new Promise(r => setImmediate(r));
    assert.equal(t.tree.team_access[OSCAR].active, false);
});
test('el acceso admite nombre o correo del directorio', () => {
    const s = setup();
    assert.equal(s.run("window.resolveAuthEmail('Oscar')"), 'osanchez@hotelguadiana.es');
    assert.equal(s.run("window.resolveAuthEmail('jrecepcion@hotelguadiana.es')"), 'dianahotelguadiana@gmail.com');
});
test('el rol solo abre sus módulos; el resto vuelve al inicio sin descargar datos', async () => {
    const access = { active: true, role: 'Recepción', edit: false, modules: 'AnalisisProduccion,AnalisisCalendario' };
    const s = setup({ access });
    await s.login('/CapaSuite/AnalisisPersonal.html');
    assert.equal(s.replaced(), 'index.html'); assert.equal(s.storage[KEY], undefined);
    const t = setup({ access });
    await t.login('/CapaSuite/AnalisisProduccion.html');
    assert.equal(t.replaced(), null); assert.equal(dia(t), '20-12');
    assert.equal(t.run("canSeeModule('CargarDatos.html')"), false);
    assert.equal(t.run("canSeeModule('index.html')"), true);
});
test('un rol con permiso de modificar no es de solo lectura; sin módulos no ve ninguno', async () => {
    const s = setup({ access: { active: true, role: 'Dirección', edit: true, modules: '' } });
    await s.login();
    assert.equal(s.run('isReadOnlyUser()'), false); assert.equal(s.run("canSeeModule('Analisis360.html')"), false);
});
test('las fichas existentes reciben los permisos de su rol y guardar usuarios los conserva', async () => {
    const s = setup({ uid: OWNER, access: { active: false, role: 'Comercial' } });
    await s.login(); await new Promise(r => setImmediate(r));
    assert.equal(s.tree.team_access[OSCAR].active, false);
    assert.doesNotMatch(s.tree.team_access[OSCAR].modules, /AnalisisPersonal|CargarDatos/);
    await s.run("saveRolePermissions({ ...DEFAULT_ROLE_PERMISSIONS, 'Dirección': { edit: true, modules: 'Analisis360' } }, getLocalSystemUsers())");
    await s.run('saveSystemUsers(getLocalSystemUsers())');
    const f = s.tree.team_access[OSCAR];
    assert.equal(f.edit, true); assert.equal(f.modules, 'Analisis360'); assert.equal(f.active, true);
});
test('Cargar Datos exige permiso de modificar aunque la casilla esté marcada', async () => {
    const modules = 'AnalisisCompetencia,CargarDatos';
    const s = setup({ access: { active: true, role: 'Recepción', edit: false, modules } }); await s.login();
    assert.equal(s.run("canSeeModule('CargarDatos.html')"), false); assert.equal(s.run("canSeeModule('AnalisisCompetencia.html')"), true);
    const t = setup({ access: { active: true, role: 'Recepción', edit: true, modules } }); await t.login();
    assert.equal(t.run("canSeeModule('CargarDatos.html')"), true);
});
test('la reserva que dejó esta pestaña al recargarse no bloquea; la de otro equipo sí, 90 s', async () => {
    const intento = async (sid, edad) => {
        const s = setup({ uid: OWNER, session: { capasuite_sync_session: 'cs_vieja' }, locks: { [sid]: Date.now() - edad } });
        await s.login(); s.context.CapaStorage.setItem(KEY, '{"dia":"22-12"}');
        await s.run('uploadToCloud()').catch(() => {});
        return JSON.parse(s.tree.users[OWNER].hotelData).dia;
    };
    assert.equal(await intento('cs_vieja', 1000), '22-12');
    assert.equal(await intento('cs_otroPC', 1000), '20-12');
    assert.equal(await intento('cs_otroPC', 100000), '22-12');
});
test('Nuevo Archivo no borra los datos guardados', () => {
    const html = fs.readFileSync('AnalisisCompetencia.html', 'utf8');
    assert.doesNotMatch(html, /removeItem\('revenue_data_v2'\)/);
});
test('con Competencia vacía en la nube, guardar sube la copia local entera', async () => {
    const K = 'revenue_data_v2', dias = [{ dateISO: '2026-12-22', p: 1 }, { dateISO: '2026-12-23', p: 2 }];
    const s = setup({ uid: OWNER }); await s.login();
    s.storage[K] = JSON.stringify({ data: dias, competitors: ['A'] });
    s.context.CapaStorage.setItem(K, JSON.stringify({ data: dias, competitors: ['A'], manualPricesSavedAt: 'x' }));
    await s.run('uploadToCloud()');
    assert.deepEqual(JSON.parse(s.tree.users[OWNER].compData).data, dias);
    assert.deepEqual(JSON.parse(s.storage[K]).data, dias);
    s.context.CapaStorage.removeItem(K); await s.run('uploadToCloud()');
    assert.deepEqual(JSON.parse(s.tree.users[OWNER].compData).data, dias);
});
test('un archivo importado y no subido se retoma tras recargar, salvo que otro haya guardado', async () => {
    const s = setup({ uid: OWNER }); await s.login();
    s.context.CapaStorage.setItem(KEY, '{"dia":"22-12"}'); // se recarga sin llegar a subir
    const reabrir = async sync => {
        const t = setup({ uid: OWNER }); Object.assign(t.storage, s.storage);
        if (sync) { t.tree.users[OWNER]._fieldSync = { lastSync: 8, hotelData: 8 }; t.tree.users[OWNER].hotelData = '{"dia":"otro"}'; }
        await t.login(); await t.run('uploadToCloud()'); return JSON.parse(t.tree.users[OWNER].hotelData).dia;
    };
    assert.equal(await reabrir(false), '22-12');
    assert.equal(await reabrir(true), 'otro');
});
test('los datos viajan comprimidos, se leen igual y conviven con los antiguos sin comprimir', async () => {
    const grande = { Guadiana: Object.fromEntries(Array.from({ length: 400 }, (_, i) => ['d' + i, { hab: i % 90, texto: 'Ocupación ñ €' }])) };
    const a = setup({ uid: OWNER }); await a.login();
    a.context.CapaStorage.setItem(KEY, JSON.stringify(grande)); await a.run('uploadToCloud()');
    const nube = a.tree.users[OWNER].hotelData;
    assert.match(nube, /^gz1:/); assert.ok(nube.length < JSON.stringify(grande).length / 4);
    const b = setup({ access: { active: true, role: 'Dirección' }, local: '{"dia":"24-11"}' });
    Object.assign(b.tree.users[OWNER], structuredClone(a.tree.users[OWNER])); await b.login();
    assert.deepEqual(JSON.parse(b.storage[KEY]), grande);
    // segundo guardado, sobre un módulo ya comprimido
    grande.Guadiana.d0.hab = 7; a.context.CapaStorage.setItem(KEY, JSON.stringify(grande)); await a.run('uploadToCloud()');
    assert.deepEqual(JSON.parse(a.run('decodeCloud(' + JSON.stringify(a.tree.users[OWNER].hotelData) + ')')), grande);
});
test('si el módulo acaba igual que estaba no se sube nada', async () => {
    const s = setup({ uid: OWNER }); await s.login(); await new Promise(r => setImmediate(r));
    const antes = s.writes.length, original = s.storage[KEY];
    s.context.CapaStorage.setItem(KEY, '{"dia":"x"}'); s.context.CapaStorage.setItem(KEY, original);
    await s.run('uploadToCloud()');
    assert.equal(s.writes.length, antes); assert.equal(s.run('pendingChanges.size'), 0);
});
