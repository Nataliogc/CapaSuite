/**
 * CapaSuite - Historial de tarifas de la competencia (solo en este equipo)
 *
 * Guarda, por día y hotel, las 7 últimas tarifas DISTINTAS vistas en cada carga
 * (archivo de Expedia o bandeja automática). Al pulsar la casilla de un hotel
 * en el Detalle Diario se abre una ventanita con ese historial.
 *
 * Coste de base de datos: CERO. Todo se guarda en IndexedDB del navegador
 * (no en Firebase ni en localStorage, que ya va justo de espacio).
 * Contrapartida: el historial es de este navegador/equipo.
 */
(function () {
    'use strict';

    const DB_NAME = 'capasuite_local';
    const STORE = 'kv';
    const REC_KEY = 'comp_price_history_v1';
    const MAX_ENTRIES = 7;

    let cache = null;          // { [dateISO]: { [hotel]: [[ts|null, valor], ...] } }
    let loading = null;

    function openDb() {
        return new Promise((resolve, reject) => {
            if (!window.indexedDB) return reject(new Error('IndexedDB no disponible'));
            const req = indexedDB.open(DB_NAME, 1);
            req.onupgradeneeded = () => {
                if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
    }

    async function load() {
        if (cache) return cache;
        if (loading) return loading;
        loading = (async () => {
            try {
                const db = await openDb();
                cache = await new Promise((resolve) => {
                    const tx = db.transaction(STORE, 'readonly');
                    const r = tx.objectStore(STORE).get(REC_KEY);
                    r.onsuccess = () => resolve(r.result || {});
                    r.onerror = () => resolve({});
                });
                db.close();
            } catch (e) {
                console.warn('[Historial tarifas] No se pudo leer:', e);
                cache = {};
            }
            loading = null;
            return cache;
        })();
        return loading;
    }

    async function persist() {
        try {
            const db = await openDb();
            await new Promise((resolve, reject) => {
                const tx = db.transaction(STORE, 'readwrite');
                tx.objectStore(STORE).put(cache, REC_KEY);
                tx.oncomplete = resolve;
                tx.onerror = () => reject(tx.error);
            });
            db.close();
        } catch (e) {
            console.warn('[Historial tarifas] No se pudo guardar:', e);
        }
    }

    // Valor comparable de una casilla: número (tarifa), 'S' (completo) o 'M2' (estancia mínima)
    function cellValue(h) {
        if (!h || h.status === 'noData') return null;
        if (h.sold || h.status === 'sold') return h.isMonthClosed ? null : 'S';
        if (h.status === 'minStay') {
            let n = h.minStayDays;
            if (!n && h.raw) { const m = String(h.raw).match(/(\d+)/); if (m) n = m[1]; }
            return 'M' + (n || '');
        }
        const p = Number(h.price);
        return p > 0 ? Math.round(p) : null;
    }

    function todayISO() {
        const d = new Date();
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }

    /**
     * Registra una carga. Solo añade entrada cuando la tarifa cambia respecto
     * a la última guardada para ese día y hotel. Se queda con las 7 últimas.
     */
    async function record(data, competitors, stamp) {
        if (!Array.isArray(data) || !Array.isArray(competitors) || !competitors.length) return;
        const hist = await load();
        const ts = stamp ? new Date(stamp).getTime() : Date.now();
        const tsOk = isNaN(ts) ? Date.now() : ts;
        let changed = false;

        data.forEach(d => {
            if (!d || !d.dateISO || !d.hotels) return;
            competitors.forEach(c => {
                const name = c && c.name;
                if (!name) return;
                const h = d.hotels[name];
                const v = cellValue(h);
                if (v === null) return;
                const day = hist[d.dateISO] || (hist[d.dateISO] = {});
                const list = day[name] || (day[name] = []);

                // Primera vez: aprovechar la "carga anterior" que ya conoce la app (sin fecha)
                if (!list.length && h.change && h.change.prev > 0 && Math.round(h.change.prev) !== v) {
                    list.push([null, Math.round(h.change.prev)]);
                }
                const last = list.length ? list[list.length - 1] : null;
                if (last && last[1] === v) return;           // sin cambios
                if (last && last[0] !== null && last[0] > tsOk) return; // carga más antigua que la guardada
                list.push([tsOk, v]);
                while (list.length > MAX_ENTRIES) list.shift();
                changed = true;
            });
        });

        // Limpiar fechas ya pasadas
        const t = todayISO();
        Object.keys(hist).forEach(iso => { if (iso < t) { delete hist[iso]; changed = true; } });

        if (changed) await persist();
    }

    // ---------- Ventanita ----------
    let pop = null;

    function closePop() {
        if (pop) { pop.remove(); pop = null; }
    }

    function fmtTs(ts) {
        if (ts === null || ts === undefined) return 'Carga anterior';
        return new Date(ts).toLocaleString('es-ES', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    }

    function fmtVal(v) {
        if (v === 'S') return 'Completo';
        if (typeof v === 'string' && v[0] === 'M') return 'Est. mín. ' + v.slice(1);
        return v + ' €';
    }

    function fmtDay(iso) {
        const [y, m, d] = iso.split('-').map(Number);
        return new Date(y, m - 1, d).toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'short' });
    }

    function esc(s) {
        return String(s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
    }

    async function open(dateISO, hotel, cell) {
        closePop();
        const hist = await load();
        const list = ((hist[dateISO] || {})[hotel] || []).slice().reverse(); // más reciente arriba

        // Hora real de la última captura de tarifas y valor que muestra ahora la tabla
        let lastCapture = null;
        try {
            const raw = window.CapaStorage ? CapaStorage.getItem('revenue_data_v2') : null;
            const rd = typeof raw === 'string' ? JSON.parse(raw) : raw;
            if (rd && rd.lastUpdate) { const t = new Date(rd.lastUpdate).getTime(); if (!isNaN(t)) lastCapture = t; }
        } catch (e) { }
        let tableVal;
        try {
            const pd = (typeof processedData !== 'undefined') ? processedData : null;
            const day = Array.isArray(pd) ? pd.find(x => x && x.dateISO === dateISO) : null;
            if (day && day.hotels) tableVal = cellValue(day.hotels[hotel]);
        } catch (e) { }

        let rows = '';
        if (!list.length) {
            rows = `<div style="padding:8px 0;color:var(--text-muted,#64748b);">Aún no hay historial. Se irá guardando con cada carga de tarifas.</div>`;
        } else {
            rows = list.map((e, i) => {
                const older = list[i + 1];
                let diff = '';
                if (older && typeof e[1] === 'number' && typeof older[1] === 'number') {
                    const delta = e[1] - older[1];
                    if (delta) diff = `<span style="font-weight:700;color:${delta > 0 ? 'var(--success,#10b981)' : 'var(--danger,#ef4444)'};">${delta > 0 ? '▲ +' : '▼ '}${delta}€</span>`;
                }
                const isNow = i === 0;
                return `<div style="display:grid;grid-template-columns:1fr auto 64px;gap:10px;align-items:center;padding:5px 0;border-top:${i ? '1px solid var(--border,#e2e8f0)' : 'none'};">
                    <span style="color:var(--text-muted,#64748b);">${esc(fmtTs(e[0]))}${isNow ? ' · <b style="color:var(--primary,#6366f1);">actual</b>' : ''}</span>
                    <span style="font-weight:800;">${esc(fmtVal(e[1]))}</span>
                    <span style="text-align:right;">${diff}</span>
                </div>`;
            }).join('');
        }

        let foot = '';
        if (lastCapture) {
            const newest = list.length ? list[0][0] : null;
            const same = newest !== null && newest !== undefined && Math.abs(lastCapture - newest) < 60000;
            foot += `<div style="margin-top:6px;padding-top:6px;border-top:1px dashed var(--border,#e2e8f0);font-size:11px;color:var(--text-muted,#64748b);">` +
                `Última captura de tarifas: <b>${esc(fmtTs(lastCapture))}</b>${(list.length && !same && newest && lastCapture > newest) ? ' · sin cambios desde entonces' : ''}</div>`;
        }
        if (tableVal !== undefined && list.length && tableVal !== list[0][1]) {
            foot += `<div style="margin-top:4px;font-size:11px;font-weight:700;color:var(--danger,#ef4444);">⚠ La tabla muestra ${esc(tableVal === null ? 'sin dato' : fmtVal(tableVal))}: el historial de este equipo no coincide.</div>`;
        }

        pop = document.createElement('div');
        pop.className = 'comp-hist-pop';
        pop.style.cssText = 'position:absolute;z-index:10000;min-width:250px;max-width:320px;padding:10px 14px;border-radius:10px;' +
            'background:var(--bg-surface,#fff);color:var(--text-main,#0f172a);border:1px solid var(--border,#e2e8f0);' +
            'box-shadow:0 10px 30px rgba(0,0,0,.18);font:13px system-ui,sans-serif;';
        pop.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:4px;">
                <div><div style="font-weight:800;">${esc(hotel)}</div>
                <div style="font-size:11px;color:var(--text-muted,#64748b);">${esc(fmtDay(dateISO))} · últimos cambios de tarifa</div></div>
                <button type="button" aria-label="Cerrar" style="border:none;background:none;font-size:18px;cursor:pointer;color:inherit;">×</button>
            </div>${rows}${foot}`;
        pop.querySelector('button').onclick = closePop;
        pop.addEventListener('click', ev => ev.stopPropagation());
        document.body.appendChild(pop);

        const r = cell.getBoundingClientRect();
        const w = pop.offsetWidth, hgt = pop.offsetHeight;
        let left = r.left + window.scrollX + r.width / 2 - w / 2;
        left = Math.max(8 + window.scrollX, Math.min(left, window.scrollX + document.documentElement.clientWidth - w - 8));
        let top = r.bottom + window.scrollY + 4;
        if (r.bottom + hgt + 8 > window.innerHeight) top = r.top + window.scrollY - hgt - 4;
        pop.style.left = left + 'px';
        pop.style.top = top + 'px';
    }

    // Clic en una casilla de competidor: se captura antes del clic de la fila (Ficha de Análisis)
    document.addEventListener('click', ev => {
        const cell = ev.target && ev.target.closest ? ev.target.closest('td[data-ph-hotel]') : null;
        if (!cell) { if (pop && !pop.contains(ev.target)) closePop(); return; }
        ev.stopPropagation();
        ev.preventDefault();
        open(cell.getAttribute('data-ph-date'), cell.getAttribute('data-ph-hotel'), cell);
    }, true);
    document.addEventListener('keydown', ev => { if (ev.key === 'Escape') closePop(); });
    window.addEventListener('scroll', closePop, true);

    window.CompPriceHistory = { record, open, load };
})();
