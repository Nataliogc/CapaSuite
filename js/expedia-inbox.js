/**
 * CapaSuite - Bandeja automática de Expedia
 *
 * Una tarea programada lee cada día (10:30 y 17:00) la tabla de tarifas de
 * Expedia Partner Central y la deja en Firebase RTDB: expedia_inbox/<clave>.
 * Al abrir Análisis de Competencia, esta página comprueba la bandeja
 * (1 lectura), importa los datos con el importador de siempre (analyze)
 * y vacía la bandeja (1 escritura). Si la bandeja está vacía no hace nada más.
 *
 * La clave NO está en el código: se configura una vez con el botón
 * "Expedia auto" y se guarda en CapaStorage.
 */
(function () {
    'use strict';

    const DB_URL = 'https://capasuite-default-rtdb.europe-west1.firebasedatabase.app';
    const KEY_SETTING = 'expedia_inbox_key';
    const LAST_SETTING = 'expedia_inbox_last';
    const RECHECK_MS = 10 * 60 * 1000;
    // Días que se importan: todo el año que da Expedia, para que el Calendario y Nexus tengan tarifas de todo el año.
    const MAX_DAYS = 365;

    let lastCheck = 0;
    let busy = false;

    // Configuración por enlace (para la tarea programada): AnalisisCompetencia.html?expediaKey=k_xxx
    try {
        const qs = new URLSearchParams(location.search);
        const k = qs.get('expediaKey');
        if (k && /^k_[0-9a-f]{32}$/.test(k)) {
            try { if (window.CapaStorage) CapaStorage.setItem(KEY_SETTING, k); } catch (e) { }
            try { localStorage.setItem(KEY_SETTING, k); } catch (e) { }
            qs.delete('expediaKey');
            const rest = qs.toString();
            history.replaceState(null, '', location.pathname + (rest ? '?' + rest : '') + location.hash);
        }
    } catch (e) { }

    function setStatus(text) {
        try {
            let el = document.getElementById('expediaInboxStatus');
            if (!el) {
                el = document.createElement('div');
                el.id = 'expediaInboxStatus';
                el.setAttribute('role', 'status');
                el.style.cssText = 'position:fixed;left:-9999px;top:0;';
                document.body.appendChild(el);
            }
            el.textContent = 'Bandeja Expedia: ' + text;
        } catch (e) { }
    }

    function readSetting(name) {
        try {
            const v = (window.CapaStorage && CapaStorage.getItem(name)) || localStorage.getItem(name);
            return v ? String(v).replace(/^"|"$/g, '') : '';
        } catch (e) { return ''; }
    }

    function writeSetting(name, value) {
        try { if (window.CapaStorage) CapaStorage.setItem(name, value); } catch (e) { }
        try { localStorage.setItem(name, value); } catch (e) { }
    }

    function toast(msg, ok) {
        try {
            const el = document.createElement('div');
            el.textContent = msg;
            el.style.cssText = 'position:fixed;right:20px;bottom:20px;z-index:99999;padding:12px 18px;border-radius:10px;' +
                'font:600 14px system-ui,sans-serif;color:#fff;box-shadow:0 6px 20px rgba(0,0,0,.25);' +
                'background:' + (ok ? '#10b981' : '#ef4444');
            document.body.appendChild(el);
            setTimeout(() => el.remove(), 7000);
        } catch (e) { }
    }

    async function checkInbox(manual) {
        const key = readSetting(KEY_SETTING);
        if (!key) { setStatus('sin clave configurada'); return; }
        if (busy) return;
        // Un usuario de solo lectura no debe importar ni vaciar la bandeja.
        if (window.isReadOnlyUser && window.isReadOnlyUser()) { setStatus('usuario de solo lectura'); return; }
        if (typeof manualPricesPending !== 'undefined' && manualPricesPending) { setStatus('en espera: hay cambios de precios sin guardar'); return; } // no pisar cambios sin guardar
        if (sessionStorage.getItem('force_reset_pending') === 'true') { setStatus('en espera: reinicio pendiente'); return; }
        if (typeof analyze !== 'function') { setStatus('ERROR: importador no disponible'); return; }

        busy = true;
        lastCheck = Date.now();
        try {
            const url = `${DB_URL}/expedia_inbox/${encodeURIComponent(key)}.json`;
            const res = await fetch(url, { cache: 'no-store' });
            if (!res.ok) {
                console.warn('[Expedia auto] Bandeja no accesible:', res.status);
                setStatus('ERROR: bandeja no accesible (' + res.status + ')');
                if (manual) toast('Expedia auto: no se puede leer la bandeja (' + res.status + ')', false);
                return;
            }
            const box = await res.json();
            if (!box || !box.payload) {
                setStatus('vacía (no hay datos nuevos)');
                if (manual) toast('Expedia auto: no hay datos nuevos', true);
                return;
            }

            const last = readSetting(LAST_SETTING);
            if (last && box.capturedAt && box.capturedAt <= last) {
                await fetch(url, { method: 'DELETE' }).catch(() => { });
                setStatus('vacía (la captura ' + box.capturedAt + ' ya estaba importada)');
                return;
            }

            let rows;
            try { rows = JSON.parse(box.payload); } catch (e) { rows = null; }
            if (!Array.isArray(rows) || rows.length < 3) {
                console.warn('[Expedia auto] Datos de la bandeja no válidos');
                setStatus('ERROR: datos de la bandeja no válidos');
                return;
            }

            // Recortar al horizonte configurado (columna 0 = nombre del hotel)
            rows = rows.map(r => Array.isArray(r) ? r.slice(0, MAX_DAYS + 1) : r);

            // Importar con el mismo flujo que un archivo subido, sin ventanas de alerta
            const originalAlert = window.alert;
            window.alert = (m) => console.log('[Expedia auto]', m);
            try {
                rawData = rows;
                window.__capaImportStamp = box.capturedAt || null; // fecha real de la captura para el historial de tarifas
                analyze();
            } finally {
                window.alert = originalAlert;
                window.__capaImportStamp = null;
            }

            if (Array.isArray(processedData) && processedData.length > 0) {
                writeSetting(LAST_SETTING, box.capturedAt || new Date().toISOString());
                setStatus('IMPORTADA captura ' + (box.capturedAt || '') + ' (' + processedData.length + ' días)');
                await fetch(url, { method: 'DELETE' }).catch(() => { });
                const when = box.capturedAt ? new Date(box.capturedAt).toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' }) : '';
                toast(`✅ Tarifas de Expedia actualizadas automáticamente (${processedData.length} días${when ? ', ' + when : ''})`, true);
            } else {
                setStatus('ERROR: los datos recibidos no se pudieron importar');
                toast('Expedia auto: los datos recibidos no se pudieron importar', false);
            }
        } catch (e) {
            console.warn('[Expedia auto] Error:', e);
            setStatus('ERROR: ' + (e && e.message ? e.message : e));
        } finally {
            busy = false;
        }
    }

    window.configurarBandejaExpedia = function () {
        const current = readSetting(KEY_SETTING);
        const k = prompt('Clave de la bandeja de Expedia (importación automática).\nDéjala vacía para desactivarla.', current);
        if (k === null) return;
        writeSetting(KEY_SETTING, k.trim());
        if (k.trim()) checkInbox(true);
        else toast('Expedia auto desactivado', true);
    };

    window.comprobarBandejaExpedia = () => checkInbox(true);

    window.addEventListener('load', () => setTimeout(() => checkInbox(false), 2000));
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden && Date.now() - lastCheck > RECHECK_MS) checkInbox(false);
    });
})();
