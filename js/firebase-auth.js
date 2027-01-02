// CapaSuite Firebase Auth & Sync
// Este archivo maneja la conexión con la nube para sincronizar datos entre dispositivos

// Configuración de Firebase - Fallback para la versión en GitHub Pages
// NOTA: Es MUY importante restringir esta clave por HTTP Referrer en la consola de Google Cloud (GCP)
const _firebaseConfig = window.capasuite_firebase_config || {
    apiKey: "AIzaSyCBa1EEt-9wK7zHoz6c_ZSrB9ZsbX0qCtM", 
    authDomain: "capasuite.firebaseapp.com",
    databaseURL: "https://capasuite-default-rtdb.europe-west1.firebasedatabase.app/",
    projectId: "capasuite",
    storageBucket: "capasuite.firebasestorage.app",
    messagingSenderId: "1066499289752",
    appId: "1:1066499289752:web:3b2edef8bdec54c52c56ed"
};

// Inicializar Firebase
if (!firebase.apps.length) {
    firebase.initializeApp(_firebaseConfig);
}

// Exportar globalmente para que todas las páginas lo vean como 'auth' y 'db'
window.db = firebase.database();
window.auth = firebase.auth();

const cloudDb = window.db;
const cloudAuth = window.auth;

const SYNC_DB_KEY = "hotel_manager_db_v2";
const SYNC_CONFIG_KEY = "upload_config_db_v2";
const SYNC_COMP_KEY = "revenue_data_v2";

// MODO LOCAL: Saltarse login si estamos en localhost
const _h = window.location.hostname;
const _isLocalBypass = (_h === 'localhost' || _h === '127.0.0.1' || _h === '::1' || _h === '' || window.location.protocol === 'file:') && !localStorage.getItem('force_login_once');

if (_isLocalBypass) {
    console.log("🚀 MODO LOCAL detectado. Bypass activo.");
    window._capasuite_local_mode = true;
}

/// Directorio central y nombres amigables de usuarios de CapaSuite
const DEFAULT_SYSTEM_USERS = [
    {
        name: 'Diana',
        email: 'jrecepcion@hotelguadiana.es',
        role: 'Comercial',
        active: true,
        revoked: false
    },
    {
        name: 'Sergio',
        email: 'ssanchez@hotelguadiana.es',
        role: 'Dirección',
        active: true,
        revoked: false
    },
    {
        name: 'Oscar',
        email: 'osanchez@hotelguadiana.es',
        role: 'Dirección',
        active: true,
        revoked: false
    },
    {
        name: 'Natalio',
        email: 'comunicaciones@hotelguadiana.es',
        role: 'Administrador',
        active: true,
        revoked: false
    },
    {
        name: 'Administrador CapaSuite',
        email: 'admin@capasuite.com',
        role: 'Administrador',
        active: true,
        revoked: false
    }
];

const SYSTEM_USERS_STORAGE_KEY = 'capasuite_system_users_v1';

// ── Datos compartidos (v2.7.156) ────────────────────────────────────────────
// Todo el equipo lee los datos de la cuenta principal (Natalio). Lo que puede hacer
// cada uno depende de su ficha team_access/<uid> = { active, role }, que se guarda desde
// Usuarios y que también comprueban las reglas de Firebase:
//   Administrador → ve y modifica · resto de roles → solo lectura · revocado → sin acceso.
const DATA_OWNER_UID = '5ffhCoH1RDN1gvnLdosfPAxfCcx2';
const TEAM_UIDS = {
    'comunicaciones@hotelguadiana.es': DATA_OWNER_UID,
    'osanchez@hotelguadiana.es': 'FM2UkWt3tWatT33Xw6zjIrml5Pf1',
    'ssanchez@hotelguadiana.es': 'B49I7ynzA5XX6wVoSfq3ryX2Eu42',
    'jrecepcion@hotelguadiana.es': '3HJoFZNTuxY9QDcTUNn3q5Nijq52'
};
// Correo con el que la cuenta está dada de alta en Firebase, si es distinto del directorio.
const AUTH_EMAIL_ALIASES = { 'jrecepcion@hotelguadiana.es': 'dianahotelguadiana@gmail.com' };
const TEAM_ACCESS_KEY = 'capasuite_team_access_v1';
// Permisos por rol (v2.7.158). Se editan en Usuarios y se guardan en team_access/_roles; cada ficha
// lleva copiados los suyos (edit, modules), así el usuario solo lee la suya. Administrador lo puede todo.
const APP_MODULES = [
    ['AnalisisProduccion', 'Producción'], ['HistoricoAlojamiento', 'Histórico Alojamiento'],
    ['AnalisisSegmentos', 'Segmentos'], ['AnalisisCompetencia', 'Competencia'],
    ['AnalisisCalendario', 'Calendario'], ['CalculadoraPresupuesto', 'Presupuesto'],
    ['Analisis360', 'Análisis 360'], ['AnalisisIA', 'Análisis IA'], ['AnalisisPersonal', 'Personal'],
    ['SeguimientoRevenue', 'Seguimiento Revenue'], ['CargarDatos', 'Cargar Datos']
];
const ALL_MODULES = APP_MODULES.map(m => m[0]);
const DEFAULT_ROLE_PERMISSIONS = {
    'Dirección': { edit: false, modules: ALL_MODULES.join(',') },
    'Comercial': { edit: false, modules: ALL_MODULES.filter(m => m !== 'AnalisisPersonal' && m !== 'CargarDatos').join(',') },
    'Recepción': { edit: false, modules: 'AnalisisProduccion,AnalisisCalendario' }
};
let rolePermissions = null;
let teamAccess = null; // { uid, active, role, name, edit, modules } del usuario conectado
let teamAccessCheckedUid = null;
let teamAccessRequest = null;
try { teamAccess = JSON.parse(localStorage.getItem(TEAM_ACCESS_KEY) || 'null'); } catch {}

function setTeamAccess(access) {
    teamAccess = access;
    try {
        if (access) localStorage.setItem(TEAM_ACCESS_KEY, JSON.stringify(access));
        else localStorage.removeItem(TEAM_ACCESS_KEY);
    } catch {}
}

// Una sola lectura (unos bytes) por página: la ficha de permisos del usuario.
function ensureTeamAccess(user) {
    if (!user || teamAccessCheckedUid === user.uid) return Promise.resolve(teamAccess);
    if (teamAccessRequest) return teamAccessRequest;
    teamAccessRequest = (async () => {
        if (user.uid === DATA_OWNER_UID) {
            setTeamAccess({ uid: user.uid, active: true, role: 'Administrador' });
            seedTeamAccess();
        } else {
            try {
                const snap = await withCloudTimeout(cloudDb.ref('team_access/' + user.uid).once('value'), 'permisos');
                const val = snap.val();
                setTeamAccess(val && typeof val.active === 'boolean' ? {
                    uid: user.uid, active: val.active, role: String(val.role || ''), name: String(val.name || ''),
                    edit: val.edit === true, modules: typeof val.modules === 'string' ? val.modules : null
                } : null);
            } catch (error) {
                const denied = /permission/i.test(String(error?.code || '') + ' ' + String(error?.message || ''));
                // Sin conexión se conservan los últimos permisos conocidos de este mismo usuario.
                if (denied || teamAccess?.uid !== user.uid) setTeamAccess(null);
            }
        }
        teamAccessCheckedUid = user.uid;
        applyModuleAccess();
        return teamAccess;
    })().finally(() => { teamAccessRequest = null; });
    return teamAccessRequest;
}

function permissionsFor(role, roles) {
    if (role === 'Administrador') return { edit: true, modules: ALL_MODULES.join(',') };
    const r = roles?.[role] || DEFAULT_ROLE_PERMISSIONS[role] || { edit: false, modules: '' };
    return { edit: r.edit === true, modules: String(r.modules ?? '') };
}

function buildTeamAccess(users, roles) {
    const access = { _roles: roles };
    for (const u of users) {
        if (!u?.uid || u.uid === DATA_OWNER_UID) continue;
        const role = u.role || 'Comercial';
        access[u.uid] = { active: u.active !== false && u.revoked !== true, role, name: u.name || '', ...permissionsFor(role, roles) };
    }
    return access;
}

async function loadRolePermissions() {
    if (rolePermissions) return rolePermissions;
    const saved = (await cloudDb.ref('team_access/_roles').once('value')).val();
    rolePermissions = { ...DEFAULT_ROLE_PERMISSIONS, ...(saved || {}) };
    return rolePermissions;
}

// Guarda los permisos y los copia en la ficha de cada usuario, en una sola escritura.
async function saveRolePermissions(roles, users) {
    await cloudDb.ref('team_access').set(buildTeamAccess(_migrateLegacyUserEmails(users).users, roles));
    rolePermissions = roles;
}
window.APP_MODULES = APP_MODULES;
window.loadRolePermissions = loadRolePermissions;
window.saveRolePermissions = saveRolePermissions;

// La primera vez crea las fichas o les añade los permisos de su rol; no reactiva ni cambia a nadie.
async function seedTeamAccess() {
    if (_readStorage('capasuite_team_access_seeded') === '2') return;
    try {
        const ref = cloudDb.ref('team_access');
        const current = (await ref.once('value')).val();
        if (current == null) await ref.set(buildTeamAccess(getLocalSystemUsers(), DEFAULT_ROLE_PERMISSIONS));
        else if (!current._roles) {
            const next = { _roles: DEFAULT_ROLE_PERMISSIONS };
            for (const [uid, a] of Object.entries(current)) next[uid] = { ...a, ...permissionsFor(a.role, DEFAULT_ROLE_PERMISSIONS) };
            await ref.set(next);
        }
        _writeStorage('capasuite_team_access_seeded', '2');
    } catch (e) {
        console.warn('CapaSuite: no se pudieron preparar los permisos del equipo.', e?.message || e);
    }
}

function moduleOf(href) {
    const name = String(href || '').split(/[?#]/)[0].split('/').pop().replace(/\.html$/, '');
    return ALL_MODULES.includes(name) ? name : null;
}

function canSeeModule(href) {
    const name = moduleOf(href);
    if (!name || !teamAccess || !teamAccess.active || teamAccess.role === 'Administrador' || typeof teamAccess.modules !== 'string') return true;
    if (teamAccess.uid !== (cloudAuth.currentUser?.uid || getSavedAuthSession()?.uid)) return true;
    // Cargar Datos solo sirve para modificar: sin ese permiso no se abre aunque esté marcado.
    if (name === 'CargarDatos' && isReadOnlyUser()) return false;
    return teamAccess.modules.split(',').includes(name);
}
window.canSeeModule = canSeeModule;

// ── Solo lectura (v2.7.159): ni subir archivos, ni guardar, ni borrar, en ningún módulo ──
const WRITE_ACTIONS = [
    'clearData', 'openBarMatrixModal', 'openMinPriceModal', 'openCompConfig', 'saveManualPrices', 'triggerHistoryUpload', 'configurarBandejaExpedia', 'comprobarBandejaExpedia',
    'saveDayCustomException', 'removeDayCustomException', 'saveMinPriceConfig', 'resetMinPrices',
    'saveCuposModal', 'removeCurrentCupos', 'saveManualEvent', 'deleteEvent',
    'saveCommissionsFromModal', 'resetDefaultCommissions', 'saveCustomBudget', 'saveCustomSegmentBudget',
    'saveSegmentCorrection', 'resetSegmentMapping', 'saveCostModalInputs', 'saveYieldModalInputs', 'saveStaffModalInputs'
];
const WRITE_SELECTOR = [
    ...WRITE_ACTIONS.map(fn => '[onclick*="' + fn + '("]'),
    '[onclick*="excelEvents"]', '#dropZone', '#upload-section', '#dayDetailApplyAndSaveBtn', '#navModalSaveBtn',
    '#import-button', '#importBackup', '#captureNow'
].join(',');

function blockWrite(event) {
    const target = event.target;
    if (!isReadOnlyUser() || !target || !target.closest) return;
    const isFile = target.matches('input[type="file"]') || (event.type === 'drop' && event.dataTransfer?.files?.length);
    if (!isFile && !(event.type === 'click' && target.closest(WRITE_SELECTOR))) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type !== 'change') alert('Tu usuario es de solo lectura: no puede subir ni modificar datos.');
}

function applyReadOnlyMode() {
    const readOnly = isReadOnlyUser();
    document.documentElement?.classList?.toggle('capa-readonly', readOnly);
    if (!readOnly) return;
    // Si se quedó a medias en «Nuevo Archivo», se vuelve a los datos normales.
    try { sessionStorage.removeItem('coming_from_new_upload'); sessionStorage.removeItem('force_reset_pending'); } catch {}
    if (document.head && !document.getElementById('capa-readonly-style')) {
        const style = document.createElement('style');
        style.id = 'capa-readonly-style';
        style.textContent = WRITE_SELECTOR.split(',').map(sel => '.capa-readonly ' + (sel.includes('openMinPriceModal') ? 'button' : '') + sel).join(',') + '{display:none !important}' +
            '.capa-readonly #view-upload::before{content:"Cargando los datos de competencia…";display:block;padding:80px 20px;text-align:center;color:var(--text-muted,#64748b)}';
        document.head.append(style);
    }
}

// Oculta enlaces, tarjetas y pestañas de los módulos que el rol no tiene.
function applyModuleAccess() {
    if (typeof document === 'undefined' || !document.querySelectorAll) return;
    applyReadOnlyMode();
    const toggle = (el, ok) => {
        if (!ok && !el._moduleHidden) { el._moduleHidden = true; el._moduleDisplay = el.style.display; el.style.display = 'none'; }
        else if (ok && el._moduleHidden) { el._moduleHidden = false; el.style.display = el._moduleDisplay; }
    };
    document.querySelectorAll('a[href]').forEach(a => { if (moduleOf(a.getAttribute('href'))) toggle(a, canSeeModule(a.getAttribute('href'))); });
    document.querySelectorAll('.module-options input').forEach(i => toggle(i.parentNode, canSeeModule(i.value)));
}
window.applyModuleAccess = applyModuleAccess;

// Crea la cuenta de Firebase sin cerrar la sesión del Administrador y envía el correo para elegir clave.
window.createTeamAccount = async function (email) {
    const app = firebase.initializeApp(_firebaseConfig, 'alta_' + Date.now());
    let uid;
    try {
        const secondary = app.auth();
        await secondary.setPersistence(firebase.auth.Auth.Persistence.NONE);
        // Clave aleatoria que nadie conoce: la persona elige la suya desde el correo.
        const random = Array.from(crypto.getRandomValues(new Uint8Array(24)), b => b.toString(16).padStart(2, '0')).join('');
        uid = (await secondary.createUserWithEmailAndPassword(email, random)).user.uid;
        await secondary.signOut();
    } finally {
        app.delete().catch(() => {});
    }
    let mailed = true;
    try { await cloudAuth.sendPasswordResetEmail(email); } catch (e) { mailed = false; console.warn('CapaSuite: correo de alta no enviado:', e); }
    return { uid, mailed };
};

// Cuenta de la que se leen los datos.
function currentDataUid(user = cloudAuth.currentUser) {
    if (!user) return undefined;
    return teamAccess?.uid === user.uid && teamAccess.active ? DATA_OWNER_UID : user.uid;
}

function isReadOnlyUser() {
    if (!teamAccess || !teamAccess.active || teamAccess.uid === DATA_OWNER_UID || teamAccess.role === 'Administrador' || teamAccess.edit === true) return false;
    const uid = cloudAuth.currentUser?.uid || getSavedAuthSession()?.uid;
    return teamAccess.uid === uid;
}
window.isReadOnlyUser = isReadOnlyUser;
window.getSharedRole = uid => teamAccess && teamAccess.uid === uid ? teamAccess.role : null;

// Admite nombre o correo y devuelve el correo con el que existe la cuenta en Firebase.
window.resolveAuthEmail = function (input) {
    const text = String(input || '').toLowerCase().trim();
    const user = getLocalSystemUsers().find(u => (u.email || '').toLowerCase().trim() === text || (u.name || '').toLowerCase().trim() === text);
    const email = (user?.email || text).toLowerCase().trim();
    return AUTH_EMAIL_ALIASES[email] || email;
};

// Corrige correos antiguos, añade el uid de Firebase y elimina claves guardadas en el directorio.
function _migrateLegacyUserEmails(users) {
    if (!Array.isArray(users)) return { users, changed: false };
    let changed = false;
    const migrated = users.filter(Boolean).map(u => {
        const next = { ...u };
        if ((next.email || '').toLowerCase().trim() === 'dianahotelguadiana@gmail.com') {
            next.email = 'jrecepcion@hotelguadiana.es';
            changed = true;
        }
        const uid = TEAM_UIDS[(next.email || '').toLowerCase().trim()];
        if (!next.uid && uid) { next.uid = uid; changed = true; }
        if ('pass' in next) { delete next.pass; changed = true; }
        return next;
    });
    return { users: migrated, changed };
}
window.normalizeSystemUsers = users => _migrateLegacyUserEmails(users).users;

function getLocalSystemUsers() {
    try {
        const raw = _readStorage(SYSTEM_USERS_STORAGE_KEY);
        if (raw) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed) && parsed.length > 0) { const { users, changed } = _migrateLegacyUserEmails(parsed); if (changed) _writeStorage(SYSTEM_USERS_STORAGE_KEY, JSON.stringify(users)); return users; }
        }
    } catch {}
    return _migrateLegacyUserEmails(DEFAULT_SYSTEM_USERS).users;
}

async function getSystemUsersAsync() {
    let users = getLocalSystemUsers();
    if (cloudDb && typeof cloudDb.ref === 'function') {
        try {
            const snap = await cloudDb.ref('system_users').once('value');
            const val = snap ? snap.val() : null;
            if (val) {
                const cloudList = Array.isArray(val) ? val : Object.values(val);
                if (cloudList && cloudList.length > 0) {
                    const { users: migrated, changed } = _migrateLegacyUserEmails(cloudList); users = migrated; if (changed) cloudDb.ref('system_users').set(users).catch(() => {});
                    _writeStorage(SYSTEM_USERS_STORAGE_KEY, JSON.stringify(users));
                }
            }
        } catch (e) {
            console.warn('CapaSuite: usando directorio local de usuarios:', e?.message || e);
        }
    }
    return users;
}

async function saveSystemUsers(usersList) {
    if (!Array.isArray(usersList)) return false;
    usersList = _migrateLegacyUserEmails(usersList).users;
    _writeStorage(SYSTEM_USERS_STORAGE_KEY, JSON.stringify(usersList));
    usersList.forEach(u => {
        if (u.email && u.name) {
            USER_DISPLAY_NAMES[u.email.toLowerCase().trim()] = u.name;
        }
    });
    if (cloudDb && typeof cloudDb.ref === 'function') {
        try {
            await saveRolePermissions(await loadRolePermissions(), usersList);
            await cloudDb.ref('system_users').set(usersList);
        } catch (e) {
            console.warn('CapaSuite: no se pudo guardar en nube system_users:', e);
            alert('⚠️ El cambio solo se ha guardado en este navegador, no en la nube. Los permisos del usuario NO han cambiado.');
            return false;
        }
    }
    return true;
}

const USER_DISPLAY_NAMES = {
    'jrecepcion@hotelguadiana.es': 'Diana',
    'dianahotelguadiana@gmail.com': 'Diana',
    'ssanchez@hotelguadiana.es': 'Sergio',
    'osanchez@hotelguadiana.es': 'Oscar',
    'comunicaciones@hotelguadiana.es': 'Natalio',
    'admin@capasuite.com': 'Administrador CapaSuite'
};

function getUserDisplayName(user) {
    if (!user) return 'Usuario';
    const email = (typeof user === 'string' ? user : (user.email || '')).toLowerCase().trim();
    if (USER_DISPLAY_NAMES[email]) {
        return USER_DISPLAY_NAMES[email];
    }
    try {
        const sysUsers = getLocalSystemUsers();
        const found = sysUsers.find(u => u.email && u.email.toLowerCase().trim() === email);
        if (found && found.name) return found.name;
    } catch {}
    if (typeof user === 'object' && user.uid && teamAccess?.uid === user.uid && teamAccess.name) return teamAccess.name;
    if (typeof user === 'object' && user.displayName) {
        return user.displayName;
    }
    return email || 'Usuario';
}

window.getUserDisplayName = getUserDisplayName;
window.CAPASUITE_USERS = USER_DISPLAY_NAMES;
window.getSystemUsers = getLocalSystemUsers;
window.getSystemUsersAsync = getSystemUsersAsync;
window.saveSystemUsers = saveSystemUsers;
window.DEFAULT_SYSTEM_USERS = DEFAULT_SYSTEM_USERS;

const AUTH_SESSION_KEY = 'capasuite_auth_session_v1';
const AUTH_RECONNECT_KEY = 'capasuite_auth_reconnect_v1';
const AUTH_LOGGED_OUT_KEY = 'capasuite_explicit_logout_v1';

// Asegurar persistencia permanente de forma segura (LOCAL con fallback a SESSION / NONE si el entorno no lo soporta)
(function _initAuthPersistence() {
    try {
        if (cloudAuth && typeof cloudAuth.setPersistence === 'function' && firebase?.auth?.Auth?.Persistence) {
            const P = firebase.auth.Auth.Persistence;
            if (P.LOCAL) {
                cloudAuth.setPersistence(P.LOCAL).catch((err) => {
                    console.warn('CapaSuite: persistencia LOCAL asíncrona no disponible, probando SESSION:', err?.message || err);
                    try {
                        if (P.SESSION) cloudAuth.setPersistence(P.SESSION).catch(() => {});
                    } catch {}
                });
            }
        }
    } catch (err) {
        console.warn('CapaSuite: persistencia LOCAL no soportada en este entorno:', err?.message || err);
        try {
            if (cloudAuth && typeof cloudAuth.setPersistence === 'function' && firebase?.auth?.Auth?.Persistence?.SESSION) {
                cloudAuth.setPersistence(firebase.auth.Auth.Persistence.SESSION).catch(() => {});
            }
        } catch {}
    }
})();

function _readStorage(key) {
    try { if (typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function') { const v = localStorage.getItem(key); if (v != null) return v; } } catch {}
    try { if (typeof CapaStorage !== 'undefined' && typeof CapaStorage.getItem === 'function') return CapaStorage.getItem(key); } catch {}
    return null;
}
function _writeStorage(key, val) {
    try { if (typeof localStorage !== 'undefined' && typeof localStorage.setItem === 'function') localStorage.setItem(key, val); } catch {}
    try { if (typeof originalSetItem === 'function') originalSetItem(key, val); } catch {}
}
function _removeStorage(key) {
    try { if (typeof localStorage !== 'undefined' && typeof localStorage.removeItem === 'function') localStorage.removeItem(key); } catch {}
    try { if (typeof originalRemoveItem === 'function') originalRemoveItem(key); } catch {}
}

function saveAuthSession(user, reconnectCreds) {
    if (!user) return null;
    const session = {
        uid: user.uid || 'saved',
        email: (user.email || '').toLowerCase().trim(),
        displayName: getUserDisplayName(user),
        savedAt: Date.now()
    };
    _writeStorage(AUTH_SESSION_KEY, JSON.stringify(session));
    _removeStorage(AUTH_LOGGED_OUT_KEY);
    _removeStorage('force_login_once');
    if (session.email && _readStorage('capasuite_remember_user_disabled') !== '1') {
        try { _writeStorage('capasuite_remembered_user', session.email); } catch {}
    }
    if (reconnectCreds && reconnectCreds.email && reconnectCreds.pass) {
        try {
            _writeStorage(AUTH_RECONNECT_KEY, btoa(unescape(encodeURIComponent(JSON.stringify({
                email: reconnectCreds.email,
                pass: reconnectCreds.pass
            })))));
        } catch {}
    }
    return session;
}

function getSavedAuthSession() {
    if (_readStorage(AUTH_LOGGED_OUT_KEY) === '1') return null;
    try {
        const raw = _readStorage(AUTH_SESSION_KEY);
        if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed && (parsed.email || parsed.uid)) {
                parsed.displayName = parsed.displayName || getUserDisplayName(parsed.email || parsed);
                return parsed;
            }
        }
    } catch {}
    return null;
}

function clearSavedAuthSession() {
    _removeStorage(AUTH_SESSION_KEY);
    _removeStorage(AUTH_RECONNECT_KEY);
    _writeStorage(AUTH_LOGGED_OUT_KEY, '1');
}

let _reconnectInFlight = null;
let _reconnectRejected = false; // la nube ha rechazado la clave guardada
async function trySilentReconnect() {
    if (_reconnectInFlight) return _reconnectInFlight;
    if (_readStorage(AUTH_LOGGED_OUT_KEY) === '1') return null;
    if (!cloudAuth || typeof cloudAuth.signInWithEmailAndPassword !== 'function') return null;
    const raw = _readStorage(AUTH_RECONNECT_KEY);
    if (!raw) return null;
    _reconnectInFlight = (async () => {
        try {
            const creds = JSON.parse(decodeURIComponent(escape(atob(raw))));
            if (!creds || !creds.email || !creds.pass) return null;
            if (typeof cloudAuth.setPersistence === 'function' && firebase?.auth?.Auth?.Persistence) {
                try {
                    const P = firebase.auth.Auth.Persistence;
                    await cloudAuth.setPersistence(P.LOCAL).catch(async () => {
                        if (P.SESSION) await cloudAuth.setPersistence(P.SESSION).catch(() => {});
                    });
                } catch (persErr) {
                    console.warn('CapaSuite: persistencia en reconexión no disponible:', persErr?.message || persErr);
                }
            }
            const res = await cloudAuth.signInWithEmailAndPassword(creds.email, creds.pass);
            if (res && res.user) saveAuthSession(res.user);
            return res?.user || null;
        } catch (err) {
            _reconnectRejected = /wrong-password|user-not-found|user-disabled|invalid-credential|INVALID_LOGIN_CREDENTIALS/i.test(String(err?.code || '') + ' ' + String(err?.message || ''));
            console.warn('CapaSuite: reconexión silenciosa aplazada:', err?.message || err);
            return null;
        } finally {
            _reconnectInFlight = null;
        }
    })();
    return _reconnectInFlight;
}

window.saveAuthSession = saveAuthSession;
window.getSavedAuthSession = getSavedAuthSession;
window.clearSavedAuthSession = clearSavedAuthSession;
window.trySilentReconnect = trySilentReconnect;

if (cloudAuth && typeof cloudAuth.signOut === 'function') {
    const _origSignOut = cloudAuth.signOut.bind(cloudAuth);
    cloudAuth.signOut = async function (...args) {
        clearSavedAuthSession();
        _writeStorage('force_login_once', 'true');
        stopCloudListener();
        window._initialDownloadDone = false;
        try {
            await _origSignOut(...args);
        } finally {
            const currentPath = window.location.pathname || '';
            const isHome = currentPath.endsWith('index.html') || currentPath.endsWith('/') || currentPath === '';
            if (!isHome) {
                window.location.href = 'index.html';
            } else if (typeof document !== 'undefined') {
                const loginSection = document.getElementById('login-container');
                const mainContent = document.getElementById('dashboard-main');
                const mainHeader = document.getElementById('mainHeader');
                const mainNav = document.getElementById('mainNav');
                if (loginSection) loginSection.style.display = 'flex';
                if (mainContent) mainContent.style.display = 'none';
                if (mainHeader) mainHeader.style.display = 'none';
                if (mainNav) mainNav.style.display = 'none';
                if (typeof window.initRememberedUser === 'function') {
                    window.initRememberedUser();
                }
            }
        }
    };
}

/**
 * Función para proteger las páginas
 */
function checkAuth() {
    return new Promise((resolve) => {
        // En modo local, resolvemos inmediatamente sin esperar a Firebase
        if (_isLocalBypass) {
            // Actualizar UI de nav global si existe (cuando cargue el DOM)
            const showLocalLabel = () => {
                const navEmail = document.getElementById('userEmailNav');
                if (navEmail) {
                    navEmail.innerHTML = '<span style="color:#ef4444; font-weight:800; cursor:pointer;" onclick="localStorage.setItem(\'force_login_once\', \'true\'); location.reload()">🚀 MODO LOCAL (Inicia Sesión para Nube)</span>';
                }
            };
            // checkAuth runs on 'load', when DOMContentLoaded has usually already fired.
            if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', showLocalLabel);
            else showLocalLabel();
            resolve({ email: 'Local Mode', uid: 'local', isLocal: true });
            return;
        }

        if (typeof cloudAuth.onAuthStateChanged !== 'function') {
            resolve(getSavedAuthSession());
            return;
        }

        cloudAuth.onAuthStateChanged(async (user) => {
            const currentPath = window.location.pathname;
            const isHome = currentPath.endsWith('index.html') || currentPath.endsWith('/') || currentPath === "";

            if (!user) {
                const savedSession = getSavedAuthSession();
                if (savedSession) {
                    if (window.renderNexusUserWidget) window.renderNexusUserWidget(savedSession);
                    const reconnectedUser = await trySilentReconnect();
                    if (reconnectedUser) {
                        resolve(reconnectedUser);
                        return;
                    }
                    if (_reconnectRejected) {
                        // Sesión sin cuenta real en la nube: mostraría datos antiguos. Hay que entrar de nuevo.
                        clearSavedAuthSession();
                        if (isHome) window.location.reload();
                        else window.location.href = 'index.html';
                        resolve(null);
                        return;
                    }
                    resolve(savedSession);
                    return;
                }
                stopCloudListener();
                window._initialDownloadDone = false;
                if (!isHome) {
                    window.location.href = 'index.html';
                }
                resolve(null);
            } else {
                saveAuthSession(user);
                const access = await ensureTeamAccess(user);
                if (access && access.uid === user.uid && !access.active) {
                    alert('Tu acceso a CapaSuite está revocado. Contacta con el Administrador.');
                    await cloudAuth.signOut();
                    resolve(null);
                    return;
                }
                if (!canSeeModule(currentPath)) {
                    window.location.replace('index.html');
                    resolve(null);
                    return;
                }
                prepareCloudAccount(currentDataUid(user));
                console.log("👤 CapaSuite: Usuario identificado como " + user.email);

                // Actualizar nombre de usuario en la barra de navegación si existe el elemento
                if (window.renderNexusUserWidget) window.renderNexusUserWidget(user);

                // Si acabamos de entrar, descargar datos
                if (!window._initialDownloadDone) {
                    const downloaded = await downloadFromCloud();
                    if (!downloaded) { scheduleSyncRetry(); resolve(user); return; }
                    window._initialDownloadDone = true;
                    startCloudListener(currentDataUid(user));
                    // Refrescar página si hay funciones de renderizado
                    const globalUpdate = window.updateAll || window.renderAll || window.render || window.init || window.initView;
                    if (typeof globalUpdate === 'function') globalUpdate();
                }
                resolve(user);
            }
        });
    });
}

// Con los últimos permisos conocidos se oculta lo no permitido antes de consultar la nube.
if (!_isLocalBypass) {
    if (!canSeeModule(window.location.pathname)) window.location.replace('index.html');
    window.addEventListener('DOMContentLoaded', applyModuleAccess);
    applyModuleAccess();
    // En captura: se ejecuta antes que cualquier botón o zona de arrastre de la página.
    for (const type of ['click', 'change', 'drop']) window.addEventListener(type, blockWrite, true);
}

// Ejecutar protección al cargar
window.addEventListener('load', checkAuth);

// Only changes made in this tab are sent. Remote downloads never become writes.
const syncFields = {
    [SYNC_DB_KEY]: 'hotelData',
    [SYNC_CONFIG_KEY]: 'configData',
    [SYNC_COMP_KEY]: 'compData',
    segment_forecast_v2: 'segmentForecast',
    segment_mappings_Guadiana: 'segmentMappingsGuadiana',
    segment_mappings_Cumbria: 'segmentMappingsCumbria',
    // Configuración que altera los cálculos de varios módulos: debe ser idéntica en todos los dispositivos.
    manual_cupos_v1: 'manualCupos',
    custom_events: 'customEvents',
    custom_segment_mapping_v2: 'customSegmentMapping',
    channel_commissions_Guadiana: 'channelCommissionsGuadiana',
    channel_commissions_Cumbria: 'channelCommissionsCumbria',
    capasuite_room_costs_v1: 'roomCosts',
    capasuite_yield_strategy_v1: 'yieldStrategy',
    capasuite_pricing_matrix_2027_v1: 'pricingMatrix2027',
    capasuite_occ_tiers_jan_feb_v1: 'occTiersJanFeb',
    capasuite_pricing_matrix_master_v2: 'pricingMatrixMasterV2',
    capasuite_occ_tiers_master_v2: 'occTiersMasterV2',
    daily_otb_snapshots_v1: 'otbSnapshots',
    capasuite_pricing_exceptions_v1: 'pricingExceptions'
};
const fieldToSyncKey = Object.fromEntries(Object.entries(syncFields).map(([k, f]) => [f, k]));
const CLIENT_SESSION_ID = 'cs_' + Math.random().toString(36).substring(2, 9) + '_' + Date.now().toString(36);

// Settings that existed only locally before being synced: upload the local copy once if the cloud lacks it.
// If the database rules reject these fields, they are dropped so the core data keeps syncing.
const EXTENDED_SYNC_KEYS = new Set([
    'manual_cupos_v1', 'custom_events', 'custom_segment_mapping_v2',
    'channel_commissions_Guadiana', 'channel_commissions_Cumbria',
    'capasuite_room_costs_v1', 'capasuite_yield_strategy_v1',
    'capasuite_pricing_matrix_2027_v1', 'capasuite_occ_tiers_jan_feb_v1',
    'capasuite_pricing_matrix_master_v2', 'capasuite_occ_tiers_master_v2',
    'daily_otb_snapshots_v1', 'capasuite_pricing_exceptions_v1'
]);
let extendedSyncDisabled = false;
const isSyncedKey = key => Object.hasOwn(syncFields, key) && !(extendedSyncDisabled && EXTENDED_SYNC_KEYS.has(key));
const originalSetItem = CapaStorage.setItem.bind(CapaStorage);
const originalRemoveItem = CapaStorage.removeItem.bind(CapaStorage);
const pendingChanges = new Map();
let applyingCloud = false;
let uploadInFlight = null;
let cloudListener = null;
let cloudListenerUid = null;
let listenerPausedByVisibility = false;
let syncRetryTimer = null;
let syncRetryDelay = 0;

function getLocalFieldVersions(uid) {
    try {
        const raw = CapaStorage.getItem('cloud_field_versions_' + uid);
        return raw ? JSON.parse(raw) : {};
    } catch {
        return {};
    }
}

function saveLocalFieldVersions(uid, versions) {
    try {
        originalSetItem('cloud_field_versions_' + uid, JSON.stringify(versions));
    } catch (e) {
        console.warn('CapaSuite: no se pudieron guardar versiones locales de sincronización', e);
    }
}

function syncStatus(message, failed = false) {
    let status = document.getElementById('capasuiteSyncStatus');
    const anchor = document.getElementById('userEmailNav');
    if (!status && anchor && anchor.parentNode) {
        status = document.createElement('span');
        status.id = 'capasuiteSyncStatus';
        status.setAttribute('role', 'status');
        anchor.parentNode.insertBefore(status, anchor.nextSibling);
    }
    if (status) {
        status.setAttribute('title', message);
        let display = message;
        const isPending = /guardando|descargando|comprobando|pendientes/i.test(message);
        if (/sincronizado|descargados|confirmados/i.test(message) && !failed) {
            const uid = cloudAuth.currentUser?.uid;
            const isolated = uid !== DATA_OWNER_UID && Object.values(TEAM_UIDS).includes(uid) && currentDataUid() !== DATA_OWNER_UID;
            display = isolated ? '⚠️ Sin datos compartidos' : isReadOnlyUser() ? '☁️ Conectado · Solo lectura' : '☁️ Conectado';
            status.className = isolated ? 'sync-badge sync-failed' : 'sync-badge sync-synced';
        } else if (isPending && !failed) {
            // Consultar o descargar no es guardar: el distintivo debe decir lo que está pasando.
            display = /descargando/i.test(message) ? '⏳ Actualizando…' : /comprobando/i.test(message) ? '⏳ Comprobando…' : '⏳ Guardando…';
            status.className = 'sync-badge sync-pending';
        } else if (failed) {
            display = '⚠️ Offline';
            status.className = 'sync-badge sync-failed';
        } else {
            status.className = 'sync-badge';
        }
        status.textContent = display;
    }
}

const isRecord = v => v !== null && typeof v === 'object' && !Array.isArray(v);
function parseSyncValue(value) {
    if (value == null) return null;
    return typeof value === 'string' ? JSON.parse(value) : value;
}

// Three-way merge: fast recursive merge with deep equality checks on sub-branches
function mergeSyncChanges(base, local, remote) {
    if (base === local) return remote;
    if (local == null || base == null || typeof local !== 'object' || typeof base !== 'object') {
        return base === local ? remote : local;
    }
    const baseStr = JSON.stringify(base);
    if (baseStr === JSON.stringify(local)) return remote;
    if (baseStr === JSON.stringify(remote)) return local;

    if (Array.isArray(local)) {
        // Listas de días (p. ej. competencia): fusionar por fecha, no por posición.
        // Si otro dispositivo (o la importación automática de Expedia) ha cargado un rango
        // de fechas distinto, la versión remota manda y solo se conservan los cambios
        // locales de las fechas que siguen existiendo.
        const isDayList = arr => Array.isArray(arr) && arr.length > 0 && arr.every(x => isRecord(x) && typeof x.dateISO === 'string');
        if (isDayList(local) && isDayList(remote) && Array.isArray(base)) {
            const byDate = arr => new Map((arr || []).filter(isRecord).map(x => [x.dateISO, x]));
            const baseMap = byDate(base), localMap = byDate(local);
            return remote.map(r => {
                const l = localMap.get(r.dateISO);
                const b = baseMap.get(r.dateISO);
                if (!l || !b) return r;
                return mergeSyncChanges(b, l, r);
            });
        }
        if (!Array.isArray(base) || !Array.isArray(remote) || base.length !== local.length || remote.length !== local.length) {
            return local;
        }
        return local.map((value, index) => mergeSyncChanges(base[index], value, remote[index]));
    }
    const merged = isRecord(remote) ? { ...remote } : {};
    const keys = new Set([...Object.keys(base), ...Object.keys(local)]);
    for (const key of keys) {
        if (['__proto__', 'prototype', 'constructor'].includes(key)) continue;
        if (!Object.hasOwn(local, key)) {
            if (Object.hasOwn(base, key)) delete merged[key];
        } else {
            const value = mergeSyncChanges(base[key], local[key], merged[key]);
            if (value === undefined) delete merged[key];
            else merged[key] = value;
        }
    }
    return merged;
}

function writeLocalSyncValue(key, value) {
    if (value == null) originalRemoveItem(key);
    else originalSetItem(key, JSON.stringify(value));
}

// ── Control de versiones ligero (v2.7.155) ─────────────────────────────────
// Cada módulo lleva en _fieldSync: marca de tiempo del servidor, contador de revisión (_rev),
// huella del contenido (_hash) y bloqueos de escritura (_locks). Así se puede guardar sin
// descargar antes el módulo entero y se evita volver a descargar lo que ya está en local.
const LOCK_TTL_MS = 90 * 1000;
// Una reserva hecha por esta misma pestaña antes de recargarse ya no es de nadie: no hay que esperarla.
let deadSessionId = null;
try {
    deadSessionId = sessionStorage.getItem('capasuite_sync_session');
    sessionStorage.setItem('capasuite_sync_session', CLIENT_SESSION_ID);
} catch {}
let versionControlDisabled = false;

function syncHash(str) {
    let h1 = 0x811c9dc5, h2 = 0x9747b28c;
    for (let i = 0; i < str.length; i++) {
        const c = str.charCodeAt(i);
        h1 = Math.imul(h1 ^ c, 0x01000193);
        h2 = Math.imul(h2 ^ c, 0x5bd1e995);
        h2 ^= h2 >>> 13;
    }
    return str.length.toString(36) + '.' + (h1 >>> 0).toString(36) + '.' + (h2 >>> 0).toString(36);
}

// ── Compresión (v2.7.161): en la nube cada módulo se guarda comprimido; en el navegador, igual que siempre ──
const CLOUD_GZIP_PREFIX = 'gz1:';
function encodeCloud(text) {
    const lib = window.fflate;
    if (typeof text !== 'string' || text.length < 1000 || !lib || typeof btoa !== 'function') return text;
    const bytes = lib.deflateSync(lib.strToU8(text), { level: 9 });
    let binary = '';
    for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768));
    const packed = CLOUD_GZIP_PREFIX + btoa(binary);
    return packed.length < text.length ? packed : text;
}
function decodeCloud(raw) {
    if (typeof raw !== 'string' || !raw.startsWith(CLOUD_GZIP_PREFIX)) return raw;
    if (!window.fflate) throw new Error('Falta js/fflate.js: no se pueden abrir los datos comprimidos. Recarga la página.');
    const binary = atob(raw.slice(CLOUD_GZIP_PREFIX.length));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return window.fflate.strFromU8(window.fflate.inflateSync(bytes));
}

function validRemoteHash(meta, field) {
    const entry = isRecord(meta) && isRecord(meta._hash) ? meta._hash[field] : null;
    // La huella solo vale si se escribió junto con la marca de tiempo actual del módulo.
    return isRecord(entry) && typeof entry.h === 'string' && entry.t != null && entry.t === meta[field] ? entry.h : null;
}

function localMatchesHash(key, hash) {
    if (!hash) return false;
    try {
        const raw = CapaStorage.getItem(key);
        if (typeof raw === 'string' && syncHash(raw) === hash) return true;
        const value = parseSyncValue(raw);
        return value != null && syncHash(JSON.stringify(value)) === hash;
    } catch {
        return false;
    }
}

function freshForeignLocks(meta, field) {
    const locks = isRecord(meta) && isRecord(meta._locks) ? meta._locks[field] : null;
    if (!isRecord(locks)) return [];
    const now = Date.now();
    return Object.entries(locks)
        .filter(([sid, t]) => sid !== CLIENT_SESSION_ID && sid !== deadSessionId && typeof t === 'number' && Math.abs(now - t) < LOCK_TTL_MS)
        .map(([sid]) => sid);
}

function rememberRemoteVersion(localVersions, meta, field, trustRev) {
    if (meta[field] != null) localVersions[field] = meta[field];
    if (!isRecord(localVersions._rev)) localVersions._rev = {};
    if (freshForeignLocks(meta, field).length) {
        delete localVersions._rev[field];
    } else if (trustRev) {
        const rev = isRecord(meta._rev) ? meta._rev[field] : undefined;
        if (typeof rev === 'number') localVersions._rev[field] = rev;
        else delete localVersions._rev[field];
    }
}

// Descarga solo los módulos cuyo contenido remoto es distinto del local.
async function pullChangedFields(uid, remoteMeta, opts = {}) {
    const { includeMissingLocal = false, useTimeout = false, knownHashes = null, verify = false } = opts;
    if (!isRecord(remoteMeta)) return [];
    const snapshotVersions = getLocalFieldVersions(uid);
    const toFetch = [];
    const remember = []; // [field, trustRev]
    const absent = [];

    for (const [key, field] of Object.entries(syncFields)) {
        if (!isSyncedKey(key)) continue;
        const remoteTime = remoteMeta[field];
        const remoteHash = validRemoteHash(remoteMeta, field);

        if (knownHashes && Object.hasOwn(knownHashes, field)) {
            // Módulo que acabamos de subir: si nadie lo ha cambiado después, no hay nada que bajar.
            if (!remoteHash || remoteHash === knownHashes[field]) remember.push([field, true]);
            else toFetch.push(field);
            continue;
        }

        const localExists = CapaStorage.getItem(key) != null;
        if (!localExists) {
            // Si ya se comprobó que tampoco existe en la nube, no se vuelve a pedir hasta que alguien lo guarde.
            if (remoteTime || (includeMissingLocal && !snapshotVersions._absent?.[field])) toFetch.push(field);
            continue;
        }
        // Al abrir la página se comprueba con la huella que lo local es de verdad lo último (sin descargar nada).
        const stale = verify && remoteTime && remoteHash && !pendingChanges.has(key) && !localMatchesHash(key, remoteHash);
        if (!stale && (!remoteTime || remoteTime === snapshotVersions[field])) {
            remember.push([field, false]);
            continue;
        }
        if (!pendingChanges.has(key) && localMatchesHash(key, remoteHash)) {
            // Ya lo tenemos (p. ej. lo guardó otra pestaña de este navegador): no se descarga.
            remember.push([field, true]);
            continue;
        }
        toFetch.push(field);
    }

    const changedKeys = [];
    if (toFetch.length) {
        console.log('☁️ CapaSuite: descargando ' + toFetch.length + ' módulo(s) modificados: ' + toFetch.join(', '));
        syncStatus('Descargando ' + toFetch.length + ' módulo(s)…');
        const results = await Promise.all(toFetch.map(async field => {
            const request = cloudDb.ref('users/' + uid + '/' + field).once('value');
            const snap = useTimeout ? await withCloudTimeout(request, 'descarga_' + field) : await request;
            return { field, val: decodeCloud(snap.val()) };
        }));
        if (currentDataUid() !== uid) return [];
        for (const { field, val } of results) {
            const changed = applySingleCloudField(field, val);
            if (changed) changedKeys.push(changed);
            if (val == null && !remoteMeta[field]) absent.push(field);
            remember.push([field, true]);
        }
    } else {
        console.log('☁️ CapaSuite: Caché local sincronizada. 0 módulos descargados.');
    }

    const localVersions = getLocalFieldVersions(uid);
    if (absent.length) localVersions._absent = { ...localVersions._absent, ...Object.fromEntries(absent.map(f => [f, true])) };
    for (const [field, trustRev] of remember) rememberRemoteVersion(localVersions, remoteMeta, field, trustRev);
    if (remoteMeta.lastSync) localVersions.lastSync = remoteMeta.lastSync;
    saveLocalFieldVersions(uid, localVersions);

    if (changedKeys.length) {
        window.dispatchEvent(new CustomEvent('capasuite-data-synced', { detail: { keys: changedKeys, source: 'cloud' } }));
    }
    return changedKeys;
}

// Reserva un módulo para escribirlo. Solo transmite la ficha _fieldSync (pocos bytes).
// mode 'fast': nadie lo ha cambiado desde nuestra última sincronización → se sube sin descargar.
// mode 'merge': ha cambiado o no lo sabemos → transacción clásica con fusión.
// mode 'busy': otro dispositivo lo está guardando ahora mismo → se reintenta más tarde.
async function acquireFieldLock(uid, field, localVersions) {
    const knownTs = localVersions[field];
    const knownRev = isRecord(localVersions._rev) ? localVersions._rev[field] : undefined;
    let mode = 'merge';
    let busy = false;
    const metaRef = cloudDb.ref('users/' + uid + '/_fieldSync');
    const result = await withCloudTimeout(metaRef.transaction(current => {
        busy = false;
        const meta = isRecord(current) ? { ...current } : {};
        if (isRecord(current) && freshForeignLocks(meta, field).length) {
            busy = true;
            return undefined; // abortar
        }
        const revs = isRecord(meta._rev) ? { ...meta._rev } : {};
        const currentRev = typeof revs[field] === 'number' ? revs[field] : 0;
        mode = (typeof knownRev === 'number' && knownRev === currentRev && knownTs != null && meta[field] === knownTs) ? 'fast' : 'merge';
        revs[field] = currentRev + 1;
        meta._rev = revs;
        const allLocks = isRecord(meta._locks) ? { ...meta._locks } : {};
        const now = Date.now();
        const fieldLocks = {};
        for (const [sid, t] of Object.entries(isRecord(allLocks[field]) ? allLocks[field] : {})) {
            if (sid !== deadSessionId && typeof t === 'number' && Math.abs(now - t) < LOCK_TTL_MS) fieldLocks[sid] = t;
        }
        fieldLocks[CLIENT_SESSION_ID] = now;
        allLocks[field] = fieldLocks;
        meta._locks = allLocks;
        meta._writer = CLIENT_SESSION_ID;
        return meta;
    }, undefined, false), 'reserva_' + field);
    if (!result || !result.committed) return { mode: busy ? 'busy' : 'merge-unlocked' };
    return { mode };
}

function applySingleCloudField(field, rawValue) {
    const key = fieldToSyncKey[field];
    if (!key || !isSyncedKey(key)) return null;
    const prev = applyingCloud;
    applyingCloud = true;
    try {
        rawValue = decodeCloud(rawValue);
        const pending = pendingChanges.get(key);
        const currentRaw = CapaStorage.getItem(key);
        const serializedValue = rawValue == null ? null : (typeof rawValue === 'string' ? rawValue : JSON.stringify(rawValue));
        if (!pending && serializedValue === currentRaw) return null;
        const remote = parseSyncValue(rawValue);
        const local = pending || field === 'compData' ? parseSyncValue(currentRaw) : null;
        // Si en la nube no hay nada, lo local es la única copia: no se borra ni se recorta.
        if (remote == null && local != null) return null;
        const merged = pending ? mergeSyncChanges(pending.base, local, remote) : remote;
        const nextRaw = merged == null ? null : JSON.stringify(merged);
        if (nextRaw !== currentRaw) {
            writeLocalSyncValue(key, merged);
            if (pending) pending.base = remote;
            return key;
        }
        if (pending) pending.base = remote;
        return null;
    } catch (error) {
        console.error("CapaSuite: no se pudo aplicar '" + field + "' desde la nube.", error);
        return null;
    } finally {
        applyingCloud = prev;
    }
}

function applyCloudData(cloudData) {
    const prev = applyingCloud;
    applyingCloud = true;
    const changedKeys = [];
    try {
        for (const [key, field] of Object.entries(syncFields)) {
            if (!isSyncedKey(key) || !Object.hasOwn(cloudData, field)) continue;
            const changed = applySingleCloudField(field, cloudData[field]);
            if (changed) changedKeys.push(changed);
        }
        if (changedKeys.length) {
            window.dispatchEvent(new CustomEvent('capasuite-data-synced', { detail: { keys: changedKeys, source: 'cloud' } }));
        }
    } finally {
        applyingCloud = prev;
    }
    return changedKeys;
}

function seedMissingCloudSettings(cloudData) {
    for (const key of EXTENDED_SYNC_KEYS) {
        if (!isSyncedKey(key) || pendingChanges.has(key) || Object.hasOwn(cloudData, syncFields[key])) continue;
        if (CapaStorage.getItem(key) != null) pendingChanges.set(key, { base: null, version: 1 });
    }
}

function scheduleSyncRetry() {
    if (syncRetryTimer || !cloudAuth.currentUser) return;
    syncRetryDelay = Math.min(syncRetryDelay ? syncRetryDelay * 2 : 5000, 120000);
    syncRetryTimer = setTimeout(async () => {
        syncRetryTimer = null;
        if (!cloudAuth.currentUser) return;
        try {
            if (!window._initialDownloadDone) {
                if (!(await downloadFromCloud())) { scheduleSyncRetry(); return; }
                const globalUpdate = window.updateAll || window.renderAll || window.render || window.init || window.initView;
                if (typeof globalUpdate === 'function') globalUpdate();
            } else if (pendingChanges.size) {
                await uploadToCloud();
            }
            syncRetryDelay = 0;
        } catch (error) {
            if (error?.code === 'FIELD_BUSY') syncRetryDelay = Math.min(syncRetryDelay, 10000); // la espera es corta: reintentar pronto
            else console.error('Reintento de sincronización fallido:', error);
            scheduleSyncRetry();
        }
    }, syncRetryDelay);
}

window.addEventListener('online', () => {
    if (syncRetryTimer) { clearTimeout(syncRetryTimer); syncRetryTimer = null; }
    syncRetryDelay = 0;
    if (cloudAuth.currentUser && (!window._initialDownloadDone || pendingChanges.size)) scheduleSyncRetry();
});

function scheduleCloudUpload() {
    if (window._syncTimer) clearTimeout(window._syncTimer);
    window._syncTimer = null;
    if (!pendingChanges.size || !cloudAuth.currentUser || !window._initialDownloadDone) return;
    window._syncTimer = setTimeout(() => {
        window._syncTimer = null;
        uploadToCloud().catch(error => { if (error?.code !== 'FIELD_BUSY') console.error('Error guardando cambios en la nube:', error); });
    }, 1000);
}

const FIREBASE_OP_TIMEOUT_MS = 15000;
function withCloudTimeout(promise, opName) {
    let t;
    const timeout = new Promise((_, reject) => {
        t = setTimeout(() => {
            const err = new Error('Tiempo de espera agotado al conectar con Firebase (' + opName + '). No se ha podido confirmar la causa; revisa la conexión y el estado del servicio.');
            err.code = 'FIREBASE_TIMEOUT';
            reject(err);
        }, FIREBASE_OP_TIMEOUT_MS);
    });
    return Promise.race([promise, timeout]).finally(() => {
        if (t) clearTimeout(t);
    });
}

async function uploadToCloud() {
    if (uploadInFlight) return uploadInFlight;
    const user = cloudAuth.currentUser;
    if (!user) throw new Error('Primero debes iniciar sesión.');
    if (isReadOnlyUser()) { pendingChanges.clear(); return true; }
    const uid = currentDataUid(user);
    prepareCloudAccount(uid);
    if (!window._initialDownloadDone && !(await downloadFromCloud())) throw new Error('No se ha podido descargar la versión actual de la nube.');
    if (!pendingChanges.size) return true;
    if (window._syncTimer) clearTimeout(window._syncTimer);
    window._syncTimer = null;
    const changes = [...pendingChanges].map(([key, change]) => ({
        key,
        field: syncFields[key],
        base: change.base,
        version: change.version,
        local: parseSyncValue(CapaStorage.getItem(key))
    }));
    // Los datos de competencia se sustituyen, nunca se borran de la nube.
    // Y si tras varios cambios el módulo ha quedado igual que estaba, no hay nada que subir.
    for (const change of [...changes]) {
        const unchanged = change.base != null && JSON.stringify(change.base) === JSON.stringify(change.local);
        if (unchanged || (change.field === 'compData' && change.local == null)) {
            pendingChanges.delete(change.key);
            changes.splice(changes.indexOf(change), 1);
        }
    }
    if (!changes.length) { forgetSaved(uid); syncStatus('Sincronizado con la nube'); return true; }
    syncStatus('Guardando cambios…');
    uploadInFlight = (async () => {
        const lockedFields = [];
        const fieldSyncRef = cloudDb.ref('users/' + uid + '/_fieldSync');
        try {
            const now = firebase.database.ServerValue.TIMESTAMP;
            const metaUpdates = {
                'lastSync': now,
                '_fieldSync/lastSync': now,
                '_fieldSync/_writer': CLIENT_SESSION_ID
            };
            const writtenHashes = {};
            const knownVersions = getLocalFieldVersions(uid);

            for (const change of changes) {
                const field = change.field;
                let mode = 'merge';
                if (!versionControlDisabled) {
                    try {
                        const lock = await acquireFieldLock(uid, field, knownVersions);
                        if (lock.mode === 'busy') {
                            const busyError = new Error('Otro dispositivo está guardando ' + field + '; se reintentará en unos segundos.');
                            busyError.code = 'FIELD_BUSY';
                            throw busyError;
                        }
                        if (lock.mode === 'fast' || lock.mode === 'merge') lockedFields.push(field);
                        mode = lock.mode === 'fast' ? 'fast' : 'merge';
                    } catch (lockError) {
                        const denied = /permission/i.test(String(lockError?.code || '') + ' ' + String(lockError?.message || ''));
                        if (!denied) throw lockError;
                        console.warn('CapaSuite: las reglas no permiten el control de versiones; se usa el guardado clásico.');
                        versionControlDisabled = true;
                        mode = 'merge';
                    }
                }

                const fieldRef = cloudDb.ref('users/' + uid + '/' + field);
                let uploaded;
                if (mode === 'fast') {
                    // Nadie ha cambiado este módulo desde nuestra última sincronización:
                    // se sube directamente, sin descargar antes la versión de la nube.
                    uploaded = change.local == null ? null : JSON.stringify(change.local);
                    await withCloudTimeout(fieldRef.set(encodeCloud(uploaded)), 'guardado_' + field);
                } else {
                    const result = await withCloudTimeout(fieldRef.transaction(currentRaw => {
                        const raw = isRecord(currentRaw) && Object.hasOwn(currentRaw, field) ? currentRaw[field] : currentRaw;
                        const remote = parseSyncValue(decodeCloud(raw));
                        const merged = remote == null ? change.local : mergeSyncChanges(change.base, change.local, remote);
                        return merged == null ? null : encodeCloud(JSON.stringify(merged));
                    }, undefined, false), 'guardado_' + field);

                    if (!result.committed) throw new Error('El servidor no confirmó el guardado de ' + field + '.');

                    const committedRaw = result.snapshot.val();
                    const unwrapped = decodeCloud(isRecord(committedRaw) && Object.hasOwn(committedRaw, field) ? committedRaw[field] : committedRaw);
                    applySingleCloudField(field, unwrapped);
                    uploaded = unwrapped == null ? null : (typeof unwrapped === 'string' ? unwrapped : JSON.stringify(unwrapped));
                }

                metaUpdates['_fieldSync/' + field] = now;
                if (!versionControlDisabled) {
                    const hash = uploaded == null ? null : syncHash(uploaded);
                    writtenHashes[field] = hash;
                    metaUpdates['_fieldSync/_hash/' + field] = hash == null ? null : { h: hash, t: now };
                    if (lockedFields.includes(field)) metaUpdates['_fieldSync/_locks/' + field + '/' + CLIENT_SESSION_ID] = null;
                } else {
                    writtenHashes[field] = null;
                }
            }

            const userRef = cloudDb.ref('users/' + uid);
            if (typeof userRef.update === 'function') {
                await withCloudTimeout(userRef.update(metaUpdates), 'guardado_metadata');
            }
            lockedFields.length = 0;

            if (currentDataUid() !== uid) return false;

            for (const change of changes) {
                const pending = pendingChanges.get(change.key);
                if (pending?.version === change.version) pendingChanges.delete(change.key);
                else if (pending) pending.base = change.local;
            }
            forgetSaved(uid);

            // Guardar las marcas reales del servidor (no la hora de este PC) leyendo solo la ficha _fieldSync.
            try {
                const metaSnap = await withCloudTimeout(fieldSyncRef.once('value'), 'comprobacion_metadata');
                const remoteMeta = metaSnap && typeof metaSnap.val === 'function' ? metaSnap.val() : null;
                if (remoteMeta) await pullChangedFields(uid, remoteMeta, { knownHashes: writtenHashes });
            } catch (metaError) {
                console.warn('CapaSuite: guardado correcto, pero no se pudo leer la ficha de versiones.', metaError);
            }

            syncStatus('Guardado en la nube');
            console.log('☁️ CapaSuite: ' + changes.length + ' módulo(s) guardados correctamente.');
            return true;
        } catch (error) {
            if (lockedFields.length) {
                const release = {};
                for (const field of lockedFields) release['_locks/' + field + '/' + CLIENT_SESSION_ID] = null;
                fieldSyncRef.update(release).catch(() => {});
            }
            if (error?.code === 'FIELD_BUSY') {
                console.log('☁️ CapaSuite: ' + error.message);
                syncStatus('Cambios pendientes de guardar');
                scheduleSyncRetry();
                throw error;
            }
            const isCloudQuota = error?.code !== 'FIREBASE_TIMEOUT' && error?.name !== 'QuotaExceededError' && /quota|limit|bandwidth|exceeded/i.test(String(error?.message || ''));
            syncStatus(isCloudQuota ? '⚠️ Límite de Firebase indicado por el servicio. Cambios pendientes.' : 'Error al guardar en la nube. Cambios pendientes.', true);
            const denied = /permission/i.test(String(error?.code || '') + ' ' + String(error?.message || ''));
            if (denied && !extendedSyncDisabled && changes.some(change => EXTENDED_SYNC_KEYS.has(change.key))) {
                console.warn('CapaSuite: la nube rechazó los ajustes compartidos; se sincronizarán solo los datos principales.');
                extendedSyncDisabled = true;
                for (const key of EXTENDED_SYNC_KEYS) pendingChanges.delete(key);
            }
            scheduleSyncRetry();
            throw error;
        } finally {
            uploadInFlight = null;
        }
    })();
    const result = await uploadInFlight;
    if (pendingChanges.size) scheduleCloudUpload();
    return result;
}

let downloadInFlight = null;
let downloadInFlightUid = null;
function downloadFromCloud() {
    const uid = currentDataUid();
    if (downloadInFlight && downloadInFlightUid === uid) return downloadInFlight;
    downloadInFlightUid = uid;
    const request = performCloudDownload();
    downloadInFlight = request;
    const clear = () => { if (downloadInFlight === request) downloadInFlight = null; };
    request.then(clear, clear);
    return request;
}

async function performCloudDownload() {
    const user = cloudAuth.currentUser;
    if (!user) return false;
    await ensureTeamAccess(user);
    if (cloudAuth.currentUser?.uid !== user.uid) return false;
    const uid = currentDataUid(user);
    const readOnly = isReadOnlyUser();
    prepareCloudAccount(uid);
    syncStatus('Comprobando versión…');
    try {
        const localVersions = getLocalFieldVersions(uid);
        let metaSnap = null;
        try {
            metaSnap = await withCloudTimeout(cloudDb.ref('users/' + uid + '/_fieldSync').once('value'), 'comprobacion_metadata');
        } catch (metaErr) {
            console.warn('CapaSuite: no se pudo consultar _fieldSync, intentando acceso directo.', metaErr);
        }

        const remoteMeta = metaSnap && typeof metaSnap.val === 'function' ? metaSnap.val() : null;
        const hasValidMeta = remoteMeta && typeof remoteMeta === 'object' && (typeof remoteMeta.lastSync === 'number' || typeof remoteMeta.hotelData === 'number');

        if (!hasValidMeta) {
            console.log('☁️ CapaSuite: sincronización completa inicial / migración...');
            const snapshot = await withCloudTimeout(cloudDb.ref('users/' + uid).once('value'), 'descarga_completa');
            if (currentDataUid() !== uid) return false;
            const cloudData = snapshot.val() || {};
            applyCloudData(cloudData);
            if (!readOnly) seedMissingCloudSettings(cloudData);

            const now = Date.now();
            const initMeta = { lastSync: now };
            for (const field of Object.values(syncFields)) {
                if (Object.hasOwn(cloudData, field)) initMeta[field] = now;
            }
            saveLocalFieldVersions(uid, initMeta);
            const metaRef = cloudDb.ref('users/' + uid + '/_fieldSync');
            if (!readOnly && typeof metaRef.set === 'function') {
                metaRef.set(initMeta).catch(() => {});
            }

            window._initialDownloadDone = true;
            startCloudListener(uid);
            syncStatus('Datos descargados de la nube');
            scheduleCloudUpload();
            return true;
        }

        if (!readOnly) resumeUnsaved(uid, remoteMeta);
        await pullChangedFields(uid, remoteMeta, { includeMissingLocal: true, useTimeout: true, verify: true });
        if (currentDataUid() !== uid) return false;

        for (const key of EXTENDED_SYNC_KEYS) {
            if (readOnly || !isSyncedKey(key) || pendingChanges.has(key)) continue;
            const field = syncFields[key];
            if (!remoteMeta[field] && CapaStorage.getItem(key) != null) {
                pendingChanges.set(key, { base: null, version: 1 });
            }
        }

        window._initialDownloadDone = true;
        startCloudListener(uid);
        syncStatus('Sincronizado con la nube');
        scheduleCloudUpload();
        return true;
    } catch (error) {
        const isCloudQuota = error?.code !== 'FIREBASE_TIMEOUT' && error?.name !== 'QuotaExceededError' && /quota|limit|bandwidth|exceeded/i.test(String(error?.message || ''));
        syncStatus(isCloudQuota ? '⚠️ Límite de Firebase indicado por el servicio. Usando copia local.' : 'No se pudo descargar la nube. Mostrando copia local.', true);
        console.error('Error recuperando datos de Firebase:', error);
        return false;
    }
}

function stopCloudListener() {
    if (cloudListener && cloudListenerUid) {
        try {
            cloudDb.ref('users/' + cloudListenerUid + '/_fieldSync').off('value', cloudListener);
        } catch {}
    }
    cloudListener = null;
    cloudListenerUid = null;
    listenerPausedByVisibility = false;
}

function prepareCloudAccount(uid) {
    const previous = CapaStorage.getItem('cloud_account_uid');
    if (previous && previous !== uid) {
        stopCloudListener();
        if (window._syncTimer) clearTimeout(window._syncTimer);
        window._syncTimer = null;
        window._initialDownloadDone = false;
        const backupKey = 'cloud_account_backup_' + previous;
        // Al pasar de la copia propia a los datos compartidos no se duplica nada en este navegador:
        // la copia antigua sigue en la nube, en la cuenta del usuario.
        const toShared = uid === DATA_OWNER_UID && previous === cloudAuth.currentUser?.uid;
        if (!toShared) {
        const backup = JSON.stringify({ ...Object.fromEntries(Object.keys(syncFields).map(key => [key, CapaStorage.getItem(key)])), _pendingChanges: [...pendingChanges] });
        originalSetItem(backupKey, backup);
        if (CapaStorage.getItem(backupKey) !== backup) throw new Error('No se pudo conservar la copia de la cuenta anterior.');
        }
        const restored = JSON.parse(CapaStorage.getItem('cloud_account_backup_' + uid) || '{}');
        pendingChanges.clear();
        for (const [key, change] of restored._pendingChanges || []) {
            if (Object.hasOwn(syncFields, key) && !isReadOnlyUser()) pendingChanges.set(key, change);
        }
        for (const key of Object.keys(syncFields)) {
            if (restored[key] != null) originalSetItem(key, restored[key]);
            else originalRemoveItem(key);
        }
    }
    originalSetItem('cloud_account_uid', uid);
}

window.addEventListener('capasuite-storage-warning', () => {
    syncStatus('Sin espacio para guardar de forma permanente. Copia temporal en esta pestaña.', true);
});

function startCloudListener(uid) {
    if (cloudListenerUid === uid && cloudListener) return;
    stopCloudListener();
    cloudListenerUid = uid;

    cloudListener = async snapshot => {
        if (uploadInFlight || currentDataUid() !== uid) return;
        const remoteMeta = snapshot.val();
        if (!remoteMeta) return;

        // Si es un snapshot de compatibilidad o mock de pruebas que contiene cadenas directamente:
        if (typeof remoteMeta.hotelData === 'string') {
            applyCloudData(remoteMeta);
            syncStatus(pendingChanges.size ? 'Cambios pendientes de guardar' : 'Sincronizado con la nube');
            return;
        }

        try {
            // Solo se descargan los módulos cuyo contenido no coincide con el local
            // (si lo guardó otra pestaña de este navegador, ya está aquí y no se baja).
            await pullChangedFields(uid, remoteMeta);
            syncStatus(pendingChanges.size ? 'Cambios pendientes de guardar' : 'Sincronizado con la nube');
        } catch (error) {
            syncStatus('No se pudo actualizar desde la nube.', true);
            console.error('Error en cloudListener:', error);
        }
    };

    cloudDb.ref('users/' + uid + '/_fieldSync').on('value', cloudListener, error => {
        syncStatus('Sin conexión con la nube.', true);
        console.error(error);
    });
}

if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
            if (cloudListener && cloudListenerUid) {
                try {
                    cloudDb.ref('users/' + cloudListenerUid + '/_fieldSync').off('value', cloudListener);
                } catch {}
                cloudListener = null;
                listenerPausedByVisibility = true;
                console.log('⏸️ CapaSuite: pestaña oculta. Listener Firebase pausado para ahorrar ancho de banda.');
            }
        } else {
            if (listenerPausedByVisibility && cloudAuth.currentUser) {
                listenerPausedByVisibility = false;
                console.log('▶️ CapaSuite: pestaña activa. Reanudando listener Firebase...');
                startCloudListener(currentDataUid());
                downloadFromCloud().catch(err => console.error('Error sincronizando al reactivar pestaña:', err));
            }
        }
    });
}

// Cambios aún sin subir: se apuntan en este navegador para retomarlos si se recarga o se cierra la página.
function readUnsaved(uid) {
    try { return JSON.parse(CapaStorage.getItem('cloud_unsaved_' + uid) || '{}') || {}; } catch { return {}; }
}
function rememberUnsaved(key, value) {
    const uid = currentDataUid();
    if (!uid || value == null) return;
    try {
        const list = readUnsaved(uid);
        list[key] = { t: getLocalFieldVersions(uid)[syncFields[key]] ?? null, h: syncHash(String(value)) };
        originalSetItem('cloud_unsaved_' + uid, JSON.stringify(list));
    } catch {}
}
function forgetSaved(uid) {
    const list = readUnsaved(uid);
    const left = Object.fromEntries(Object.entries(list).filter(([key]) => pendingChanges.has(key)));
    if (Object.keys(left).length) originalSetItem('cloud_unsaved_' + uid, JSON.stringify(left));
    else if (Object.keys(list).length) originalRemoveItem('cloud_unsaved_' + uid);
}
function resumeUnsaved(uid, remoteMeta) {
    for (const [key, mark] of Object.entries(readUnsaved(uid))) {
        if (!isSyncedKey(key) || pendingChanges.has(key)) continue;
        const value = CapaStorage.getItem(key);
        // La nube ya tiene exactamente ese contenido: no hay nada que volver a subir.
        if (validRemoteHash(remoteMeta, syncFields[key]) === mark.h) continue;
        // Solo si lo local sigue siendo aquello y nadie ha guardado ese módulo después.
        if (value != null && syncHash(String(value)) === mark.h && (remoteMeta[syncFields[key]] ?? null) === mark.t) {
            pendingChanges.set(key, { base: null, version: 1 });
        }
    }
    forgetSaved(uid);
}

function recordSyncChange(key, before, after) {
    if (applyingCloud || !isSyncedKey(key) || before === after) return;
    const existing = pendingChanges.get(key);
    pendingChanges.set(key, { base: existing ? existing.base : parseSyncValue(before), version: (existing?.version || 0) + 1 });
    rememberUnsaved(key, after);
    scheduleCloudUpload();
}

function readLocalWithoutEcho(key) {
    const previous = applyingCloud;
    applyingCloud = true;
    try { return CapaStorage.getItem(key); }
    finally { applyingCloud = previous; }
}

CapaStorage.setItem = function (key, value) {
    if (applyingCloud) return originalSetItem(key, value);
    // Solo lectura: los datos compartidos no se tocan, ni en este navegador ni en la nube.
    if (isSyncedKey(key) && isReadOnlyUser()) return { persistent: false, session: false, readOnly: true };
    const before = isSyncedKey(key) ? readLocalWithoutEcho(key) : null;
    const result = originalSetItem(key, value);
    recordSyncChange(key, before, value);
    return result;
};
CapaStorage.removeItem = function (key) {
    if (applyingCloud) { originalRemoveItem(key); return; }
    if (isSyncedKey(key) && isReadOnlyUser()) return;
    const before = isSyncedKey(key) ? readLocalWithoutEcho(key) : null;
    originalRemoveItem(key);
    recordSyncChange(key, before, null);
};

window.forceCloudUpload = async function () {
    if (isReadOnlyUser()) {
        alert('Tu usuario es de solo lectura: el cambio no se ha guardado. Solo un Administrador puede modificar los datos.');
        return;
    }
    try {
        await uploadToCloud();
        // Se comprueba con la huella (unos bytes), sin volver a descargar toda la producción.
        const uid = currentDataUid();
        const meta = (await cloudDb.ref('users/' + uid + '/_fieldSync').once('value')).val();
        const hash = validRemoteHash(meta, 'hotelData');
        if (hash && !localMatchesHash(SYNC_DB_KEY, hash)) throw new Error('la copia de la nube no coincide con la de este equipo; recarga la página y vuelve a intentarlo.');
        const hotels = parseSyncValue(CapaStorage.getItem(SYNC_DB_KEY)) || {};
        const years = Object.keys(hotels.Guadiana || {}).filter(y => /^\d{4}$/.test(y)).sort();
        alert('Nube verificada. Años de Guadiana guardados: ' + (years.join(', ') || 'sin datos'));
    } catch (error) {
        syncStatus('No se pudo verificar el guardado.', true);
        alert('No se ha confirmado el guardado en la nube: ' + error.message);
    }
};

window.addEventListener('beforeunload', event => {
    if (cloudAuth.currentUser && (pendingChanges.size || uploadInFlight)) {
        // Do not initiate an unreliable full-database write while closing a tab.
        event.preventDefault();
        event.returnValue = '';
    }
});
window.auth = cloudAuth;
