// Shared category rules for production and segment detail.
        const PRODUCTION_GROUPS = {
            "HABITACION": { name: "1. Habitación", keys: ["HABITACIÓN", "HABITACION", "ALOJAMIENTO", "ESTANCIA", "DUI", "DOBLE", "SUPERIOR", "SUITE", "CUADRUPLE", "TRIPLE", "FAMILIAR", "LATE CHECK OUT", "AMPLIACION", "CAMA SUPLETORIA", "REGARGO GDS", "HABITACIÓ"] },
            "DESAYUNOS": { name: "2. Desayunos", keys: ["DESAYUNO BUFFET", "DESAYUNO GRUPO", "DESAYUNO", "BUFFET"] },
            "RESTAURANTE": { name: "3. Restaurante", keys: ["RESTAURANTE", "CENA", "ALMUERZO", "CENA GRUPO", "ALMUERZO GRUPO", "CATERING", "RESTAURANTE CATERING"] },
            "OFICINAS": { name: "9. Alquileres", keys: ["ALQUILER RETENCIONES", "OFICINA", "RETENCIONES", "FIANZA", "DOMICILIACION EMPRESAS", "LIMPIEZA"] },
            "EVENTOS": { name: "4. Eventos", keys: ["COFFEE BREAK", "SALONES/ALQUILER", "AUDIOVISUALES", "SALON", "ALQUILER", "EVENTO"] },
            "CAFETERIA": { name: "5. Cafetería", keys: ["CAFETERÍA", "CAFETERIA", "BAR"] },
            "MINIBAR": { name: "6. Minibar", keys: ["MINIBAR"] },
            "SPA": { name: "7. Spa", keys: ["SPA", "BALNEARIO", "MASAJE", "TRATAMIENTO"] },
            "VARIOS": { name: "10. Varios", keys: ["LAVANDERÍA", "ARTESANÍA", "FAX", "TELÉFONO", "VARIOS", "LAVANDERIA", "ARTESANIA", "TELEFONO", "SUPLEMENTO", "MASCOTA", "CUNA", "UPGRADE", "MENSAJERIA", "GARAJE", "PARKING", "ALQUILER PLAZAS GARAJE"] }
        };
        function normalizeStr(str) { return String(str || "").toUpperCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim(); }

        function getGroupID(name) {
            const norm = normalizeStr(name);
            // Commercial segment headings are not billed production concepts.
            const segmentName = norm.replace(/\./g, '').replace(/\s+/g, ' ');
            if (['SEG', 'SEGMENTO', 'SEGMENTOS', 'AGENCIAS', 'CORPORATI', 'CORPORATIVO LINEAL',
                'CORPORATIVO DINAMICO', 'CORPORATIVO DIN', 'CORP DINAMICO',
                'TTOO DINA', 'TTOO DINAMICA', 'GRUPOS', 'GRUPO', 'DIRECTO O', 'DIRECTO OFFLINE', 'D OFF LINE',
                'DIRONLINE', 'DIR ONLINE', 'DIRECTO ONLINE', 'DIRECTO ON', 'D ON LINE', 'OTROS',
                'OTA', 'OTA/AAVV', 'PARTICULA', 'PARTICULAR', 'PARTICULARES', 'GRTANTEO',
                'GRUPO TANTEO', 'TARIFAS NEGOCIADAS', 'BONO LINE', 'BONO ONLINE', 'BONO LINEAL',
                'BONO SPA', 'EMPRESAS', 'EMPRESA', 'GRUPO AVORIS', 'GRUPO TAN', 'TARIFAS N', 'D OFF LIN', 'PEN', 'RES'].includes(segmentName)) return 'OMIT';
            // Omisiones de totales maestros
            if (norm === "PRODUCCION TOTAL" || norm === "TOTAL PRODUCCION" || norm === "TOTAL MASTER" || norm === "TOTAL") return "OMIT";

            // Si la fila es una métrica pura (HAB, PAX, PRO), la marcamos para el procesador
            if (norm === "HAB" || norm === "RMS" || norm === "RN") return "METRIC_RMS";
            if (norm === "PAX" || norm === "PERS" || norm === "PERSONAS") return "METRIC_PAX";
            if (norm === "PRO" || norm === "REV" || norm === "PROD" || norm === "VTA") return "METRIC_REV";

            const eventKeywords = ["COFFEE", "SALA", "SALON", "EVENTO", "ALQUILER", "AUDIOVISUAL", "OFICINA"];
            for (const [id, g] of Object.entries(PRODUCTION_GROUPS)) {
                if (id === "RESTAURANTE" && eventKeywords.some(k => norm.includes(k))) continue;
                if (g.keys.some(k => norm.includes(normalizeStr(k)))) return id;
            }
            return "VARIOS";
        }

// ---- Reglas comunes de cifras: Producción y 360 deben usar siempre estas funciones ----

// Habitaciones vendidas por mes: manda el total del hotel que trae el informe. La suma de conceptos
// (camas supletorias, salidas tarde…) solo se usa si ese mes no trae total.
function getHotelRooms(serviceDb, conceptRooms) {
    const master = serviceDb?.TOTAL_MASTER?.rooms || [];
    return Array.from({ length: 12 }, (_, m) => Number(master[m]) || Number(conceptRooms?.[m]) || 0);
}

// Ingreso de habitación previsto por mes. Sin desglose no se sustituye por el total, que incluye otros servicios.
function getOtbRoomRevenue(otb) {
    const rooms = otb?.breakdown?.habitacion;
    return Array.from({ length: 12 }, (_, m) => Number(rooms?.[m]) || 0);
}

// Habitaciones del hotel: las configuradas en Cargar Datos o, si no hay, las de siempre.
function getHotelCapacity(hotel) {
    const fallback = hotel === 'Cumbria' ? 59 : 108;
    try {
        const raw = typeof CapaStorage !== 'undefined' ? CapaStorage.getItem('upload_config_db_v2') : null;
        return parseInt(JSON.parse(raw || '{}')?.options?.['rooms' + hotel]) || fallback;
    } catch (e) { return fallback; }
}

// Días de un mes (midx 0-11) o del año completo (midx -1), con años bisiestos.
function getPeriodDays(year, midx) {
    const y = parseInt(year);
    return midx === -1 ? Math.round((Date.UTC(y + 1, 0, 1) - Date.UTC(y, 0, 1)) / 86400000) : new Date(y, midx + 1, 0).getDate();
}

// Comparativa de un mes: si está a medias, el año y el mes anteriores se prorratean a los mismos días.
function getMonthComparison(year, midx, prodYear, prodMonth, prodDay, now = new Date()) {
    const y = parseInt(year);
    const daysLYFull = getPeriodDays(y - 1, midx);
    const daysLMFull = midx > 0 ? getPeriodDays(y, midx - 1) : 31;
    const partial = y === now.getFullYear() && String(prodYear) === String(y) && midx === prodMonth
        && prodDay > 0 && prodDay < getPeriodDays(y, midx);
    const daysLY = partial ? Math.min(prodDay, daysLYFull) : daysLYFull;
    const daysLM = partial ? Math.min(prodDay, daysLMFull) : daysLMFull;
    return { partial, day: prodDay, daysLY, daysLM, fractionLY: daysLY / daysLYFull, fractionLM: daysLM / daysLMFull };
}

// Acumulado del año: meses comparables con el año anterior y qué parte de cada uno.
function getComparableMonths(year, revenue, prodMonth, prodDay, now = new Date()) {
    const y = parseInt(year), curY = now.getFullYear(), months = [];
    for (let m = 0; m < 12; m++) {
        if (!(revenue?.[m] > 0 || y < curY || (y === curY && m < now.getMonth()))) continue;
        const days = getPeriodDays(y, m);
        const partial = y === curY && m === prodMonth && prodDay > 0 && prodDay < days;
        months.push({ month: m, fraction: partial ? prodDay / days : 1 });
    }
    return months;
}

// Objetivo de un mes o del año. El ADR anual se pondera por habitaciones: no es la media de los 12 meses.
function getBudgetTotals(budget, midx) {
    const months = midx === -1 ? [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] : [midx];
    let rev = 0, rn = 0;
    months.forEach(m => {
        const r = parseFloat(budget?.rev?.[m]) || 0, adr = parseFloat(budget?.adr?.[m]) || 0;
        rev += r;
        rn += parseFloat(budget?.rn?.[m]) || (adr > 0 ? r / adr : 0);
    });
    return { rev, rn, adr: rn > 0 ? rev / rn : 0 };
}

// Producción por grupos de servicio; si un grupo trae fila de subtotal se usa solo esa, para no contar dos veces.
function getGroupedProduction(serviceDb) {
    const grouped = {};
    if (typeof PRODUCTION_GROUPS !== 'undefined') {
        Object.keys(PRODUCTION_GROUPS).forEach(id => { 
            grouped[id] = { name: PRODUCTION_GROUPS[id].name, revenue: new Array(12).fill(0), rooms: new Array(12).fill(0), details: [] }; 
        });
    } else {
        grouped["HABITACION"] = { name: "1. Habitación", revenue: new Array(12).fill(0), rooms: new Array(12).fill(0), details: [] };
    }

    if (!serviceDb) return grouped;

    const subtotalRowsFound = {};
    Object.values(serviceDb).forEach(s => {
        const name = typeof normalizeStr === 'function' ? normalizeStr(s.name) : String(s.name || '').toUpperCase().trim();
        if (name === "TOTAL" || name === "TOTAL_MASTER") return;
        const gid = typeof getGroupID === 'function' ? getGroupID(s.name) : (name.includes('HABIT') || name.includes('ALOJA') ? 'HABITACION' : 'VARIOS');
        if (gid && gid !== "OMIT" && (name.includes("TOTAL") || name.includes("SUBTOTAL"))) {
            const catName = (typeof PRODUCTION_GROUPS !== 'undefined' && PRODUCTION_GROUPS[gid]) ? normalizeStr(PRODUCTION_GROUPS[gid].name) : "";
            if (name.includes(catName.split('.')[1]?.trim() || "") || name.includes("ALOJAMIENTO") || name.includes("RESTAURANTE") || name.includes("DESAYUNO") || name.includes("EVENTO")) {
                subtotalRowsFound[gid] = s;
            }
        }
    });

    Object.values(serviceDb).forEach(s => {
        const name = typeof normalizeStr === 'function' ? normalizeStr(s.name) : String(s.name || '').toUpperCase().trim();
        if (name === "TOTAL" || name === "TOTAL_MASTER") return;
        const gid = typeof getGroupID === 'function' ? getGroupID(s.name) : (name.includes('HABIT') || name.includes('ALOJA') ? 'HABITACION' : 'VARIOS');
        if (gid && gid !== "OMIT" && grouped[gid]) {
            const hasSubtotal = !!subtotalRowsFound[gid];
            const isThisTheSubtotal = subtotalRowsFound[gid] === s;

            if (!hasSubtotal || isThisTheSubtotal) {
                for (let i = 0; i < 12; i++) {
                    if (s.revenue) grouped[gid].revenue[i] += (s.revenue[i] || 0);
                    if (s.rooms) grouped[gid].rooms[i] += (s.rooms[i] || 0);
                }
            }
            grouped[gid].details.push(s);
        }
    });

    return grouped;
}

// Producción de habitación por mes: ingresos de todos sus conceptos y habitaciones vendidas del hotel.
function getRoomProduction(serviceDb) {
    const room = getGroupedProduction(serviceDb).HABITACION;
    return { revenue: room.revenue, rooms: getHotelRooms(serviceDb, room.rooms) };
}
