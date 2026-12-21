const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const KEY = 'hotel_manager_db_v2';
const OWNER = '5ffhCoH1RDN1gvnLdosfPAxfCcx2', OSCAR = 'FM2UkWt3tWatT33Xw6zjIrml5Pf1';

// Base de datos simulada que aplica las mismas reglas que se publican en Firebase.
function setup({ uid = OSCAR, access, local, previous = uid, rules = true } = {}) {
    const tree = {
        users: {
            [OWNER]: { hotelData: '{"dia":"20-12"}', _fieldSync: { lastSync: 5, hotelData: 5 } },
            [OSCAR]: { hotelData: '{"dia":"24-11"}', _fieldSync: { lastSync: 1, hotelData: 1 } }
        }
    };
    if (access) tree.team_access = { [OSCAR]: access };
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
        window: { location: { hostname: 'example.com', pathname: '/x.html' }, addEventListener() {}, dispatchEvent() {} },
        document: { getElementById: () => null }, CustomEvent: function () {},
        CapaStorage: { getItem: k => storage[k] ?? null, setItem: (k, v) => { storage[k] = v; }, removeItem: k => { delete storage[k]; } },
        setTimeout: () => 1, clearTimeout() {}, alert: m => alerts.push(m), btoa, atob, escape, unescape
    });
    vm.runInContext(fs.readFileSync('js/firebase-auth.js', 'utf8'), context);
    return { run: c => vm.runInContext(c, context), storage, tree, writes, alerts, ls, context, signedOut: () => signedOut,
        login: async () => { context.window.location.pathname = '/x.html'; const r = context.checkAuth(); await onAuth(auth.currentUser); return r; } };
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
