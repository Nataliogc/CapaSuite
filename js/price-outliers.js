/**
 * Filtro de precios atípicos para la media de mercado / competencia.
 * Referencia: la MEDIANA del día (no se deja arrastrar por el propio precio atípico).
 * Se ignora un precio si está más de un 60% por encima o más de un 40% por debajo de la mediana.
 * Solo filtra si hay al menos 4 precios (con menos no hay base fiable).
 */
(function (root) {
    const OUTLIER_CONFIG = { high: 1.60, low: 0.60, minCount: 4 };

    function median(arr) {
        const s = arr.slice().sort((a, b) => a - b);
        const m = Math.floor(s.length / 2);
        return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
    }

    // prices: array de números o de objetos {name, price}
    // Devuelve { kept, outliers, median }
    function filterPriceOutliers(prices, cfg) {
        const c = Object.assign({}, OUTLIER_CONFIG, cfg || {});
        const list = (prices || []).filter(p => (typeof p === 'object' ? p.price : p) > 0);
        if (list.length < c.minCount) return { kept: list, outliers: [], median: list.length ? median(list.map(p => typeof p === 'object' ? p.price : p)) : 0 };
        const vals = list.map(p => typeof p === 'object' ? p.price : p);
        const med = median(vals);
        const kept = [], outliers = [];
        list.forEach((p, i) => {
            const v = vals[i];
            (v > med * c.high || v < med * c.low ? outliers : kept).push(p);
        });
        return { kept, outliers, median: med };
    }

    function avgWithoutOutliers(prices, cfg) {
        const { kept } = filterPriceOutliers(prices, cfg);
        if (!kept.length) return 0;
        return kept.reduce((a, p) => a + (typeof p === 'object' ? p.price : p), 0) / kept.length;
    }

    // --- MEDIA DE COMPETENCIA: única regla para Competencia, Calendario, IA y 360 ---
    const DEFAULT_MIN_PRICES = { Cumbria: 50, Guadiana: 60 };
    const cleanHotelName = name => String(name).toLowerCase().replace(/hotel|sercotel|villa|spa/g, '').trim();

    function resolveHotelMinPrice(hotelName, prices) {
        if (!hotelName) return 0;
        const map = prices || {};
        const toNumber = v => { const n = Number(v); return isNaN(n) ? 0 : n; };
        // 1. Coincidencia directa exacta
        if (map[hotelName] !== undefined && map[hotelName] !== null && map[hotelName] !== '') return toNumber(map[hotelName]);
        // 2. Coincidencia flexible (sin palabras de relleno)
        const target = cleanHotelName(hotelName);
        for (const [k, v] of Object.entries(map)) {
            const key = cleanHotelName(k);
            if (key && target && (key === target || target.includes(key) || key.includes(target))) return toNumber(v);
        }
        // 3. Suelos por defecto de nuestros hoteles
        if (target.includes('cumbria')) return DEFAULT_MIN_PRICES.Cumbria;
        if (target.includes('guadiana')) return DEFAULT_MIN_PRICES.Guadiana;
        return 0;
    }

    // Ajustes que el usuario define en Análisis de Competencia (hoteles ignorados y precios mínimos).
    function readMarketSettings() {
        const read = key => {
            const shared = typeof CapaStorage !== 'undefined' ? CapaStorage.getItem(key) : null;
            return shared ?? (typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null);
        };
        const parse = (key, fallback) => { try { return JSON.parse(read(key)) || fallback; } catch (e) { return fallback; } };
        const minPrices = Object.assign({}, DEFAULT_MIN_PRICES, parse('capasuite_hotel_min_prices', {}));
        return {
            ignored: new Set(parse('ignored_competitors', [])),
            ignoreBelowMin: String(read('capasuite_ignore_below_min')) === 'true',
            getMinPrice: name => resolveHotelMinPrice(name, minPrices)
        };
    }

    // Calcula en cada día compAvg, activeCompPrices y activeSoldComps desde el punto de vista de `hotel`.
    // competitors: lista guardada [{name}]. Si falta (datos antiguos) se usan los hoteles presentes en los datos.
    function applyMarketAverages(data, hotel, competitors, settings) {
        if (!Array.isArray(data) || data.length === 0) return data;
        const s = settings || readMarketSettings();
        const list = Array.isArray(competitors) ? competitors
            : [...new Set(data.flatMap(d => Object.keys((d && d.hotels) || {})))].map(name => ({ name }));

        // Un competidor cerrado todo el mes no está completo: no ha abierto ventas, así que no cuenta.
        const monthKey = d => d.month || (d.dateISO ? d.dateISO.slice(0, 7) : 'all');
        const monthStats = new Map();
        data.forEach(d => {
            const mKey = monthKey(d);
            if (!monthStats.has(mKey)) monthStats.set(mKey, new Map());
            const compMap = monthStats.get(mKey);
            for (const [compName, h] of Object.entries(d.hotels || {})) {
                if (!compMap.has(compName)) compMap.set(compName, { total: 0, open: 0, closed: 0 });
                const stat = compMap.get(compName);
                stat.total++;
                if (h && !h.sold && h.price > 0 && h.status !== 'sold' && h.status !== 'noData') stat.open++;
                if (h && (h.sold || h.status === 'sold')) stat.closed++;
            }
        });
        const isMonthClosed = (mKey, compName) => {
            const compMap = monthStats.get(mKey);
            if (!compMap) return false;
            let stat = compMap.get(compName);
            if (!stat) {
                const norm = String(compName).toLowerCase().trim();
                for (const [k, v] of compMap.entries()) {
                    if (String(k).toLowerCase().trim() === norm) { stat = v; break; }
                }
            }
            if (!stat || stat.open > 0 || stat.closed === 0) return false;
            return stat.total >= 5 ? (stat.closed >= 5 || stat.closed === stat.total) : stat.closed === stat.total;
        };

        const sibling = hotel === 'Guadiana' ? 'Cumbria' : (hotel === 'Cumbria' ? 'Guadiana' : '');
        const activeComps = [];
        if (sibling && !s.ignored.has(sibling)) activeComps.push(sibling);
        list.forEach(c => {
            const lower = c.name.toLowerCase();
            const isMyHotel = lower.includes(String(hotel).toLowerCase());
            const isLibere = lower.includes('líbere') || lower.includes('libere');
            if (!isMyHotel && !isLibere && c.name !== sibling && !s.ignored.has(c.name)) activeComps.push(c.name);
        });

        data.forEach(d => {
            const mKey = monthKey(d);
            for (const [name, h] of Object.entries(d.hotels || {})) {
                if (h && typeof h === 'object') { h.isMonthClosed = isMonthClosed(mKey, name); h.isOutlier = false; }
            }
            let soldComps = 0;
            const prices = [];
            activeComps.forEach(name => {
                const h = d.hotels ? d.hotels[name] : null;
                if (!h || isMonthClosed(mKey, name)) return;
                if (h.sold) { soldComps++; return; }
                if (!(h.price > 0)) return;
                const min = s.getMinPrice(name);
                if (s.ignoreBelowMin && min > 0 && h.price < min) return;
                prices.push({ name, price: h.price });
            });
            // Ignorar precios atípicos respecto a la mediana del día
            const res = filterPriceOutliers(prices);
            res.outliers.forEach(o => {
                const h = d.hotels[o.name];
                h.isOutlier = true;
                h.outlierMedian = res.median;
            });
            d.activeCompPrices = res.kept.map(p => p.price);
            d.activeSoldComps = soldComps;
            d.compAvg = d.activeCompPrices.length ? d.activeCompPrices.reduce((a, b) => a + b, 0) / d.activeCompPrices.length : 0;
        });
        return data;
    }

    const api = { filterPriceOutliers, avgWithoutOutliers, OUTLIER_CONFIG, resolveHotelMinPrice, readMarketSettings, applyMarketAverages };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    else Object.assign(root, api);
})(typeof window !== 'undefined' ? window : globalThis);
