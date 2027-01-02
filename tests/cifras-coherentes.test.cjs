const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const market = require('../js/price-outliers.js');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\r\n/g, '\n');
const fn = (html, name) => {
    const from = html.indexOf(`        function ${name}(`);
    assert.ok(from >= 0, `No existe ${name}`);
    return html.slice(from, html.indexOf('\n        }\n', from) + 11);
};
const plain = value => JSON.parse(JSON.stringify(value));

const rivals = ['Hotel A', 'Hotel B', 'Hotel Barato', 'Hotel Ignorado', 'Líbere', 'Hotel Cerrado'];
const competitors = rivals.map(name => ({ name }));
const sampleData = () => Array.from({ length: 10 }, (_, i) => ({
    dateISO: `2027-03-${String(i + 1).padStart(2, '0')}`, compAvg: 999, hotels: {
        Guadiana: { price: 70 }, Cumbria: { price: 65 }, 'Hotel A': { price: 80 }, 'Hotel B': { price: 90, sold: i === 0 },
        'Hotel Barato': { price: 50 }, 'Hotel Ignorado': { price: 120 }, 'Líbere': { price: 110 }, 'Hotel Cerrado': { price: 0, sold: true, status: 'sold' }
    }
}));
const stored = {
    ignored_competitors: JSON.stringify(['Hotel Ignorado']),
    capasuite_hotel_min_prices: JSON.stringify({ 'Hotel Barato': 55 }),
    capasuite_ignore_below_min: 'true'
};

test('Competencia, Calendario e IA obtienen la misma media en ambos hoteles', () => {
    global.CapaStorage = { getItem: key => stored[key] ?? null };
    try {
        const competencia = read('AnalisisCompetencia.html'), calendario = read('AnalisisCalendario.html');
        const settings = market.readMarketSettings();
        for (const [hotel, own, expected] of [['Guadiana', 70, (65 + 80 + 90) / 3], ['Cumbria', 65, (70 + 80 + 90) / 3]]) {
            const screen = sampleData();
            vm.runInNewContext(fn(competencia, 'getHotelMinPrice') + fn(competencia, 'recalcMarketAverages') + 'recalcMarketAverages(data);', {
                ...market, data: screen, activeHotel: hotel, competitorsList: competitors, ignoredCompetitors: settings.ignored,
                ignoreCompetitorsBelowMin: true, hotelMinPrices: { 'Hotel Barato': 55 }
            });
            const shared = market.applyMarketAverages(sampleData(), hotel, competitors);
            assert.deepEqual(plain(screen), plain(shared));
            assert.equal(shared[1].compAvg, expected);
            assert.equal(shared[0].activeSoldComps, 1, 'el cerrado todo el mes no cuenta como completo');
            const metrics = vm.runInNewContext(fn(calendario, 'getDayPriceMetrics') + 'getDayPriceMetrics("2027-03-02", day, hotel)', { day: shared[1], hotel });
            assert.equal(metrics.compAvg, Math.round(expected));
            assert.equal(metrics.diffVsComp, own - Math.round(expected));
        }
    } finally { delete global.CapaStorage; }
});

test('IA y 360 recalculan la media para el hotel en pantalla en lugar de usar la guardada', () => {
    const ia = read('AnalisisIA.html'), p360 = read('Analisis360.html');
    assert.equal(ia.split('applyMarketAverages(').length - 1, 2);
    assert.match(p360, /applyMarketAverages\(compData\.data, hotel, compData\.competitors\)/);
    for (const html of [ia, p360]) assert.match(html, /js\/price-outliers\.js/);
});

test('los datos antiguos sin lista de competidores siguen teniendo media', () => {
    const data = [{ dateISO: '2027-03-01', hotels: { Guadiana: { price: 70 }, Cumbria: { price: 60 }, 'Hotel A': { price: 80 } } }];
    const settings = { ignored: new Set(), ignoreBelowMin: false, getMinPrice: () => 0 };
    assert.equal(market.applyMarketAverages(data, 'Guadiana', undefined, settings)[0].compAvg, 70);
});

const pro = vm.createContext({ Date, Math, Array, parseInt, String });
vm.runInContext(read('js/production-groups.js') + fn(read('AnalisisProduccion.html'), 'getOtbPickup'), pro);

test('el año y el mes anteriores usan sus días reales, también en bisiesto', () => {
    const now = new Date(2027, 5, 15);
    const feb = plain(pro.getMonthComparison('2027', 1, '2027', 4, 31, now));
    assert.deepEqual([feb.partial, feb.daysLY, feb.daysLM, feb.fractionLY, feb.fractionLM], [false, 28, 31, 1, 1]);
    assert.equal(pro.getMonthComparison('2025', 1, '2025', 11, 31, now).daysLY, 29);
    assert.equal(pro.getPeriodDays('2028', -1), 366);
    assert.equal(pro.getPeriodDays('2027', -1), 365);
});

test('un mes a medias se compara con los mismos días', () => {
    const c = pro.getMonthComparison('2027', 2, '2027', 2, 10, new Date(2027, 2, 11));
    assert.equal(c.partial, true);
    assert.equal(c.daysLY, 10);
    assert.ok(Math.abs(c.fractionLY - 10 / 31) < 1e-9 && Math.abs(c.fractionLM - 10 / 28) < 1e-9);
    assert.equal(pro.getMonthComparison('2027', 2, '2027', 2, 31, new Date(2027, 3, 1)).partial, false);
    assert.equal(pro.getMonthComparison('2026', 2, '2026', 2, 10, new Date(2027, 2, 11)).partial, false);
});

test('sin carga anterior no hay pick-up y con ella se usa el ingreso de habitación', () => {
    const year = v => Array(12).fill(v);
    const otb = { rooms: year(100), revenue: year(9000), breakdown: { habitacion: year(7000) } };
    const empty = { rev: null, roomRev: null, rooms: null };
    assert.deepEqual(plain(pro.getOtbPickup(otb, undefined, -1)), empty);
    assert.deepEqual(plain(pro.getOtbPickup(otb, { rooms: year(0), revenue: year(0) }, 0)), empty);
    const prev = { rooms: year(90), revenue: year(8500), breakdown: { habitacion: year(6600) } };
    assert.deepEqual(plain(pro.getOtbPickup(otb, prev, 3)), { rev: 500, roomRev: 400, rooms: 10 });
    assert.deepEqual(plain(pro.getOtbPickup(otb, otb, -1)), { rev: 0, roomRev: 0, rooms: 0 });
    assert.equal(pro.getOtbPickup(otb, { rooms: year(90), revenue: year(8500) }, 3).roomRev, null);
});

test('Personal ofrece los años con datos y elige el actual o el más reciente', () => {
    const select = { value: '', innerHTML: '' };
    const run = (db, currentYear) => {
        const ctx = vm.createContext({ db, currentHotel: 'Cumbria', currentYear, document: { getElementById: () => select } });
        vm.runInContext(fn(read('AnalisisPersonal.html'), 'refreshYearOptions') + 'refreshYearOptions();', ctx);
        return ctx.currentYear;
    };
    assert.equal(run({ Cumbria: { 2026: {}, 2027: {}, custom_budget_2028: {} } }, '2027'), '2027');
    assert.doesNotMatch(select.innerHTML, /2028/);
    assert.equal(run({ Cumbria: { 2025: {}, 2026: {} } }, '2027'), '2026');
    assert.equal(run({}, '2027'), '2027');
});

test('Calendario no inventa pick-up al volver a calcular sin carga anterior', () => {
    for (const hotel of ['Guadiana', 'Cumbria']) {
        const year = String(new Date().getFullYear()), iso = `${year}-03-02`;
        const ctx = vm.createContext({
            ...market, revenueData: {}, marketCompetitors: [], db: { [hotel]: { [year]: { daily_otb: { [iso]: { rooms: 30, revenue: 2100 } } } } },
            CapaStorage: { getItem: () => null }, document: { getElementById: () => ({ value: hotel }) }
        });
        vm.runInContext(fn(read('AnalisisCalendario.html'), 'enrichRevenueData'), ctx);
        vm.runInContext('enrichRevenueData(); enrichRevenueData();', ctx);
        const day = ctx.revenueData[iso].occupancyData[hotel];
        assert.equal(day.otb, 30);
        assert.equal(day.otb_prev, null);
    }
});

const year = (...head) => [...head, ...Array(12 - head.length).fill(0)];

test('las habitaciones vendidas son las del total del hotel, no la suma de conceptos', () => {
    const rooms = plain(pro.getHotelRooms({ TOTAL_MASTER: { rooms: year(900, 0, 50) } }, year(1100, 80, 60)));
    assert.deepEqual(rooms.slice(0, 4), [900, 80, 50, 0], 'solo usa los conceptos el mes que no trae total');
    assert.deepEqual(plain(pro.getHotelRooms(undefined, undefined)), year());
});

test('la previsión de habitaciones nunca se rellena con el ingreso de otros servicios', () => {
    assert.deepEqual(plain(pro.getOtbRoomRevenue({ revenue: year(900, 500), breakdown: { habitacion: year(700, 0) } })), year(700, 0));
    assert.deepEqual(plain(pro.getOtbRoomRevenue({ revenue: year(900) })), year());
});

test('el objetivo anual de ADR se pondera por habitaciones', () => {
    const budget = { rev: year(1000, 9000), rn: year(20, 100), adr: year(50, 90) };
    const total = plain(pro.getBudgetTotals(budget, -1));
    assert.deepEqual([total.rev, total.rn], [10000, 120]);
    assert.ok(Math.abs(total.adr - 10000 / 120) < 1e-9);
    assert.equal(pro.getBudgetTotals({ rev: year(1000), adr: year(50) }, 0).rn, 20);
    assert.deepEqual(plain(pro.getBudgetTotals(null, -1)), { rev: 0, rn: 0, adr: 0 });
});

test('el acumulado del año compara el mes en curso por los mismos días', () => {
    const months = plain(pro.getComparableMonths('2027', year(10, 10, 10), 2, 10, new Date(2027, 2, 11)));
    assert.deepEqual(months.map(m => m.month), [0, 1, 2]);
    assert.ok(Math.abs(months[2].fraction - 10 / 31) < 1e-9);
    assert.equal(pro.getComparableMonths('2026', year(), 11, 31, new Date(2027, 2, 11)).length, 12);
});

test('la capacidad configurada se aplica a cada hotel por separado', () => {
    const ctx = vm.createContext({ CapaStorage: { getItem: () => JSON.stringify({ options: { roomsGuadiana: 104 } }) } });
    vm.runInContext(read('js/production-groups.js'), ctx);
    assert.deepEqual([ctx.getHotelCapacity('Guadiana'), ctx.getHotelCapacity('Cumbria')], [104, 59]);
    assert.deepEqual([pro.getHotelCapacity('Guadiana'), pro.getHotelCapacity('Cumbria')], [108, 59]);
});

test('Producción y 360 usan las mismas reglas y no conservan copias propias', () => {
    for (const html of [read('AnalisisProduccion.html'), read('Analisis360.html')]) {
        for (const name of ['getPeriodDays', 'getMonthComparison', 'getComparableMonths', 'getBudgetTotals', 'getOtbRoomRevenue']) {
            assert.ok(html.includes(name + '('), name);
            assert.ok(!html.includes('function ' + name + '('), name + ' duplicada');
        }
    }
});

const loadChat = (db, config) => {
    const ia = read('AnalisisIA.html');
    const ctx = vm.createContext({
        db, currentHotel: 'Guadiana', selectedAIYear: '2025', allGeneratedInsights: [],
        CapaStorage: { getItem: key => key === 'upload_config_db_v2' ? config : null }, applyMarketAverages: market.applyMarketAverages
    });
    const budgets = ia.slice(ia.indexOf('        const DEFAULT_BUDGETS = {'), ia.indexOf('        // Load AI Avatar'));
    vm.runInContext(read('js/production-groups.js') + budgets + ['getHotelRoomsCount', 'getYearBudget', 'isPastMonth', 'getRoomFigures', 'getChatYear', 'buildContextFromDB', 'generateLegacyResponse'].map(n => fn(ia, n)).join('\n'), ctx);
    return ctx;
};
const hotelYear = scale => ({
    service: {
        a: { name: 'HABITACION DOBLE', revenue: year(1000 * scale), rooms: year(20) }, b: { name: 'SUITE', revenue: year(500 * scale), rooms: year(5) },
        c: { name: 'DESAYUNO BUFFET', revenue: year(900), rooms: year() }, TOTAL_MASTER: { name: 'TOTAL_MASTER', revenue: year(1500 * scale + 900), rooms: year(20) }
    },
    otb: { revenue: year(700), rooms: year(7), breakdown: { habitacion: year(600) } }
});

test('el asistente usa los ingresos de todas las habitaciones, sin otros servicios, en ambos hoteles', () => {
    const db = { Guadiana: { 2024: hotelYear(2), 2025: hotelYear(1), custom_budget_2025: { rev: year(3000), adr: year(75) } }, Cumbria: { 2025: hotelYear(3) } };
    const c = loadChat(db), before = JSON.stringify(db);
    for (const [hotel, revenue] of [['Guadiana', 1500], ['Cumbria', 4500]]) {
        vm.runInContext('currentHotel = ' + JSON.stringify(hotel), c);
        const context = plain(c.buildContextFromDB());
        assert.equal(context.year, '2025', 'un presupuesto guardado no es un ejercicio');
        assert.deepEqual(context.monthly_production, [{ month: 'Ene', room_revenue: revenue, rooms: 20, adr: revenue / 20 }]);
        assert.equal(context.ytd_totals.total_hotel_revenue, revenue + 900);
        assert.equal(context.forecast.otb_room_revenue_open_months, 0, 'un año cerrado no tiene cartera pendiente');
        assert.match(c.generateLegacyResponse('como va enero').replace(/[.\u00a0]/g, ''), new RegExp('mes cerrado:\\*\\* \\*\\*' + revenue));
    }
    vm.runInContext('currentHotel = "Guadiana"', c);
    assert.equal(c.buildContextFromDB().budget.compliance_pct, 50);
    assert.equal(c.buildContextFromDB().historical_production[0].room_revenue, 3000);
    assert.match(c.generateLegacyResponse('comparativa'), /Cumbria lidera/);
    assert.equal(JSON.stringify(db), before);
});

test('el asistente y Personal no conservan cálculos propios de habitaciones', () => {
    const ia = read('AnalisisIA.html'), personal = read('AnalisisPersonal.html');
    assert.ok(!/roomKeys|Math\.max\(rRev, oRev\)/.test(ia));
    for (const html of [ia, personal]) { assert.match(html, /getRoomProduction\(/); assert.match(html, /js\/production-groups\.js/); }
});
