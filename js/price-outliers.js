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

    const api = { filterPriceOutliers, avgWithoutOutliers, OUTLIER_CONFIG };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    else Object.assign(root, api);
})(typeof window !== 'undefined' ? window : globalThis);
