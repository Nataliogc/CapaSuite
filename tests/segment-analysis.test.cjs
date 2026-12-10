const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const S = require('../js/segment-analysis.js');
test('Cumbria Bono Online imports as a separate segment', () => {
    const report = S.parse([
        ['Seg.', '', 'Ene.25'],
        ['Bono Online', 'Hab', 2],
        ['', 'HABITACION DOBLE', 120],
        ['OTROS', 'Hab', 1],
        ['', 'HABITACION DOBLE', 50]
    ]);
    const db = {}; S.merge(db, 'Cumbria', report);
    assert.equal(db.Cumbria[2025].segment['BONO ONLINE'].rooms[0], 2);
    assert.equal(db.Cumbria[2025].segment['BONO ONLINE'].revenue[0], 120);
    assert.equal(db.Cumbria[2025].segment.OTROS.revenue[0], 50);
});
test('historical day/month headers use the filename year and ignore Total and Porc.', () => {
    const rows = [['Seg.', '', '01/01', '02/01', 'Total', 'Porc.'], ['GRUPOS', 'Hab', 2, 3, 5, 100], ['', 'SUITE', 100, 200, 300, 100]];
    const report = S.parse(rows, 'Guadiana seg Estadistica desde dia 01-01-25 hasta 31-01-25.xlsx');
    const db = {}; S.merge(db, 'Guadiana', report);
    assert.deepEqual(Object.keys(report.years), ['2025']);
    assert.equal(S.aggregate(db.Guadiana[2025], [0]).rooms, 5);
    assert.equal(S.aggregate(db.Guadiana[2025], [0]).revenue, 300);
    assert.deepEqual(db.Guadiana[2025].segmentCoverage[0], [1, 2]);
    assert.equal(S.parse(rows, 'historico.xlsx', '01-01-2024 al 31-01-2024').years[2024].segment.GRUPOS.rooms[0], 5);
    assert.throws(() => S.parse(rows, 'historico.xlsx'), /sin año/);
    assert.throws(() => S.parse(rows, '01-01-24 al 31-01-25.xlsx'), /sin año/);
    const leap = [['Seg.', '', '29/02'], ['GRUPOS', 'Hab', 1], ['', 'SUITE', 100]];
    assert.throws(() => S.parse(leap, '01-02-25.xlsx'), /Fecha no válida/);
    assert.ok(S.parse(leap, '01-02-24.xlsx').years[2024]);
});
test('segment scope keeps coverage, isolates metrics and preserves the hotel denominator', () => {
    const hotel = { segmentCoverage: { 0: [1, 2] }, segment: { GRUPOS: { name: 'GRUPOS', revenue: [100], accommodation: [80], rooms: [2] }, OTROS: { name: 'OTROS', revenue: [900], accommodation: [720], rooms: [9] } } };
    const scoped = S.scope(hotel, 'GRUPOS');
    assert.equal(S.aggregate(scoped, [0]).revenue, 100);
    assert.equal(S.aggregate(scoped, [0]).adr, 40);
    assert.equal(S.aggregate(scoped, [0]).days, 2);
    assert.equal(S.aggregate(hotel, [0]).revenue, 1000);
    assert.equal(S.aggregate(S.scope(hotel, 'MISSING'), [0]).rooms, 0);
    assert.equal(S.scope(hotel, ''), hotel);
});
const source = () => [
    ['Seg.', '', '01/01/26', '02/01/26', '01/01/25', '02/01/25', '01-02 Ene.26', '01-02 Ene.26%'],
    ['OTROS', 'Hab', 1, 0, 0, 0, 1, 10],
    ['', 'HABITACION DUI', 50, 0, 0, 0, 50, 10],
    ['CORPORATI', 'Hab', 1, 2, 1, 1, 3, 90],
    ['', 'HABITACION DOBLE', 100, 200, 50, 50, 300, 90],
    ['', 'DESAYUNO', 10, 20, 5, 5, 30, 90],
    ['', 'Pro', 150, 220, 55, 55, 370, 90],
    [],
    ['TOTAL GENERAL', 'Hab', 2, 2, 1, 1, 4, 100],
    ['', 'HABITACION DUI', 50, 0, 0, 0, 50, 10],
    ['', 'HABITACION DOBLE', 100, 200, 50, 50, 300, 90],
    ['', 'DESAYUNO', 10, 20, 5, 5, 30, 100],
    ['', 'Pro', 150, 220, 55, 55, 370, 100]
];
test('separates years, skips totals/percentages and reconciles controls', () => {
    const r = S.parse(source(), 'from 01-01-26 to 31-01-26.xlsx');
    assert.deepEqual(Object.keys(r.years).sort(), ['2025', '2026']);
    assert.equal(r.years[2026].segment['CORPORATIVO LINEAL'].revenue[0], 330);
    assert.equal(r.years[2026].segment.OTROS.rooms[0], 1);
    assert.equal(Object.keys(r.years[2026].segment).length, 2);
});
test('imports replace only covered months, keep services, and remain idempotent', () => {
    const db = { Hotel: { 2026: { service: { preserved: 42 }, segment: { EXISTING: { name: 'EXISTING', rooms: [999, 3], revenue: [999, 80] } } } } };
    const report = S.parse(source());
    S.merge(db, 'Hotel', report);
    assert.equal(db.Hotel[2026].segment.EXISTING.revenue[1], 80);
    assert.equal(db.Hotel[2026].segment.EXISTING.revenue[0], 0);
    assert.equal(db.Hotel[2026].service.preserved, 42);
    const before = JSON.stringify(db.Hotel[2026].segment);
    S.merge(db, 'Hotel', report);
    assert.equal(JSON.stringify(db.Hotel[2026].segment), before);
});
test('ADR is weighted accommodation revenue, not breakfast or sum of monthly rates', () => {
    const db = {}; S.merge(db, 'Hotel', S.parse(source()));
    const a = S.aggregate(db.Hotel[2026], [0]);
    assert.equal(a.adr, 350 / 4);
    assert.equal(a.revenue, 380);
    assert.equal(a.days, 2);
    assert.ok(S.comparable(db.Hotel[2026], db.Hotel[2025], [0]));
    db.Hotel[2025].segmentCoverage[0] = [1];
    assert.equal(S.comparable(db.Hotel[2026], db.Hotel[2025], [0]), false);
    assert.equal(S.comparable(db.Hotel[2026], db.Hotel[2025], [1]), false);
});
test('legacy data does not invent coverage or verified ADR; zero rooms leaves ADR unavailable', () => {
    assert.equal(S.aggregate({ segment: { A: { name: 'A', rooms: [1], revenue: [50] } } }, [0]).adr, null);
    assert.equal(S.aggregate({ segmentCoverage: { 0: [1] }, segment: {} }, [0]).adr, null);
    assert.deepEqual(S.availableMonths({ segment: { A: { name: 'A', rooms: [0, 0], revenue: [0, -10] } } }), [1]);
});
test('inactive segments with zero rooms do not suppress hotel accommodation ADR', () => {
    const data = {
        segment: {
            'DIRECTO OFFLINE': { name: 'DIRECTO OFFLINE', rooms: [1100], accommodation: [68031], revenue: [68031], accommodationVerified: [true] },
            'BONO ONLINE': { name: 'BONO ONLINE', rooms: [0], accommodation: [0], revenue: [0], accommodationVerified: [false] }
        }
    };
    const agg = S.aggregate(data, [0]);
    assert.equal(agg.rooms, 1100);
    assert.equal(agg.accommodation, 68031);
    assert.equal(agg.adr, 68031 / 1100);
});
test('monthly reports use actual leap-year calendar days', () => {
    const rows = [['Seg.', '', 'Feb.24'], ['GRUPOS', 'Hab', 2], ['', 'SUITE', 100], ['', 'DESAYUNO', 20]];
    const db = {}; S.merge(db, 'Hotel', S.parse(rows));
    assert.equal(S.aggregate(db.Hotel[2024], [1]).days, 29);
    assert.equal(db.Hotel[2024].segment.GRUPOS.revenue[1], 120);
});
test('missing left-hand segment is blocking and never inherits a previous segment or becomes a total', () => {
    const rows = source(); rows[1][0] = ''; rows[3][0] = ''; rows.splice(3, 0, []);
    assert.throws(() => S.parse(rows), error => error.code === 'SEGMENT_REVIEW' && error.issues.map(b => b.cell).join(',') === 'A2,A5');
    const corrected = S.parse(rows, 'example.xlsx', undefined, { A2: 'OTROS', A5: 'GRUPOS' });
    assert.equal(corrected.years[2026].segment.GRUPOS.rooms[0], 3);
    assert.equal(rows[1][0], '');
    assert.deepEqual(corrected.corrections[0], { cell: 'A2', original: '', segment: 'OTROS' });
});
test('unknown segments must be corrected even with zero activity', () => {
    for (const invalid of ['SIN SEGMENTO', 'UNKNOWN']) {
        const rows = source(); rows[1][0] = invalid;
        assert.throws(() => S.parse(rows), error => error.code === 'SEGMENT_REVIEW' && error.issues[0].cell === 'A2');
        assert.throws(() => S.parse(rows, '', undefined, { A2: invalid }), /Segmento no válido/);
    }
});
test('correction merges complete blocks across all years and retains totals and audit trail', () => {
    const rows = source(); rows[1][0] = 'Agencias';
    const report = S.parse(rows, 'example.xlsx', undefined, { A2: 'CORPORATIVO LINEAL' });
    assert.equal(report.years[2026].segment['CORPORATIVO LINEAL'].rooms[0], 4);
    assert.equal(report.years[2026].segment['CORPORATIVO LINEAL'].revenue[0], 380);
    assert.equal(report.years[2025].segment['CORPORATIVO LINEAL'].revenue[0], 110);
    const db = {}; S.merge(db, 'Hotel', report);
    assert.equal(db.Hotel[2026].segmentCorrections[0][0].original, 'Agencias');
});
test('Excel leading empty rows retain the true A4 address', () => {
    const context = {}; vm.createContext(context);
    vm.runInContext(fs.readFileSync('js/xlsx.full.min.js', 'utf8'), context);
    const sheet = context.XLSX.utils.aoa_to_sheet([[], [], ['Seg.', '', '01/01/26'], ['', 'Hab', 1], ['', 'SUITE', 50]]);
    sheet['!ref'] = 'A3:C5';
    const rows = context.XLSX.utils.sheet_to_json(sheet, { header: 1, range: 0, blankrows: true, defval: null });
    assert.throws(() => S.parse(rows), error => error.code === 'SEGMENT_REVIEW' && error.issues[0].cell === 'A4');
});
test('invalid dates, duplicate dates, nonnumeric amounts and failed reconciliation fail before merge', () => {
    const invalid = source(); invalid[0][2] = '31/02/26';
    assert.throws(() => S.parse(invalid), /Fecha no válida/);
    const duplicate = source(); duplicate[0][3] = duplicate[0][2];
    assert.throws(() => S.parse(duplicate), /duplicada/);
    const bad = source(); bad[3][2] = 'error'; assert.throws(() => S.parse(bad), /Importe no válido/);
    const mismatch = source(); mismatch[8][2] = 100;
    assert.throws(() => S.parse(mismatch), /no cuadra/);
    assert.throws(() => S.parse(mismatch), e => e.code === 'TOTALS_MISMATCH' && e.mismatches.length > 0);
    const forced = S.parse(mismatch, '', undefined, {}, '', { allowMismatch: true });
    assert.ok(forced.mismatches.length > 0, 'importar igualmente devuelve el informe con el aviso');
    assert.throws(() => S.parse([['No report']]), /No se reconoce/);
    assert.equal(S.number('(1.234,50 €)'), -1234.5);
});
test('reading storage retains source segment names and does not write a purge', () => {
    const input = { Hotel: { 2026: { segment: { AGENCIAS: { name: 'AGENCIAS', rooms: [20] } } } } };
    const saved = JSON.stringify(input);
    const context = { window: {}, console, localStorage: { setItem() {}, removeItem() {}, getItem(key) { return key === 'v3_hotel_manager_db_v2' ? saved : null; } } };
    context.window = context;
    vm.createContext(context); vm.runInContext(fs.readFileSync('js/storage.js', 'utf8'), context);
    assert.equal(context.window.CapaStorage.getItem('hotel_manager_db_v2'), saved);
});
test('central upload uses the same parser and preserves production data', () => {
    const html = fs.readFileSync('CargarDatos.html', 'utf8');
    const start = html.indexOf('        function processDataForDB(');
    const end = html.indexOf('\n        function ', start + 1);
    const context = { SegmentAnalysis: S, db: { Hotel: { 2026: { service: { preserved: 42 }, lastProdDate: 'unchanged' } } } };
    vm.createContext(context);
    vm.runInContext(html.slice(start, end), context);
    context.processDataForDB(source(), 'Seg 01-01-26 al 02-01-26.xlsx', 'Hotel', 'Seg', '');
    assert.equal(context.db.Hotel[2026].service.preserved, 42);
    assert.equal(context.db.Hotel[2026].lastProdDate, 'unchanged');
    assert.equal(context.db.Hotel[2025].segment['CORPORATIVO LINEAL'].rooms[0], 2);
    assert.equal(context.db.Hotel[2025].updates.seg, '01-01-2025 al 02-01-2025');
});

test('channels breakdown within segments is parsed, merged and aggregated correctly', () => {
    const reportData = [
        ['Seg.', '', '01/01/26', '02/01/26'],
        ['BOOKING', 'Hab', 10, 15],
        ['', 'HABITACION DOBLE', 1000, 1500],
        ['EXPEDIA', 'Hab', 5, 5],
        ['', 'HABITACION DOBLE', 500, 500],
        ['ROIBACK', 'Hab', 8, 12],
        ['', 'HABITACION DOBLE', 800, 1200],
        ['TOTAL GENERAL', 'Hab', 23, 32],
        ['', 'HABITACION DOBLE', 2300, 3200]
    ];
    const report = S.parse(reportData, 'Seg_Canales_2026.xlsx');
    const otaSeg = report.years['2026'].segment['OTA/AAVV'];
    assert.ok(otaSeg);
    assert.equal(otaSeg.rooms[0], 35); // 10 + 15 + 5 + 5
    assert.equal(otaSeg.accommodation[0], 3500); // 2500 Booking + 1000 Expedia
    assert.ok(otaSeg.channels['Booking.com']);
    assert.ok(otaSeg.channels['Expedia']);
    assert.equal(otaSeg.channels['Booking.com'].rooms[0], 25);
    assert.equal(otaSeg.channels['Booking.com'].accommodation[0], 2500);
    assert.equal(otaSeg.channels['Expedia'].rooms[0], 10);
    assert.equal(otaSeg.channels['Expedia'].accommodation[0], 1000);

    const dirSeg = report.years['2026'].segment['DIRECTO ONLINE'];
    assert.ok(dirSeg);
    assert.ok(dirSeg.channels['Roiback']);
    assert.equal(dirSeg.channels['Roiback'].rooms[0], 20);

    const db = {};
    S.merge(db, 'Guadiana', report);
    const dbOta = db.Guadiana['2026'].segment['OTA/AAVV'];
    assert.equal(dbOta.channels['Booking.com'].rooms[0], 25);
    assert.equal(dbOta.channels['Expedia'].accommodation[0], 1000);

    const otaChannels = S.getSegmentChannels(dbOta, [0]);
    assert.equal(otaChannels.length, 2);
    const bkg = otaChannels.find(c => c.name === 'Booking.com');
    assert.equal(bkg.rooms, 25);
    assert.equal(bkg.accommodation, 2500);
    assert.equal(bkg.adr, 100);
    // Por defecto, sin comisiones:
    assert.equal(bkg.commissionPct, 0);
    assert.equal(bkg.commissionAmount, 0);
    assert.equal(bkg.netAccommodation, 2500);
    assert.equal(bkg.netAdr, 100);
    assert.equal(bkg.netMarginPct, 100);

    const netAgg = S.aggregateNet(db.Guadiana['2026'], [0]);
    assert.equal(netAgg.rooms, 55); // 35 OTA + 20 Direct
    assert.equal(netAgg.grossAccommodation, 5500); // 3500 OTA + 2000 Direct
    assert.equal(netAgg.totalCommissions, 0);
    assert.equal(netAgg.netAccommodation, 5500);
    assert.equal(netAgg.grossAdr, 100);
    assert.equal(netAgg.netAdr, 100);

    // Si el usuario configura una comisión personalizada en el modal:
    S.saveChannelCommissionConfig('Guadiana', { 'Booking.com': { pct: 18, fixedPerRN: 0 } });
    const bkgCustom = S.calculateNetMetrics(2500, 25, 'Booking.com', 'Guadiana');
    assert.equal(bkgCustom.commissionPct, 18);
    assert.equal(bkgCustom.commissionAmount, 450);
    assert.equal(bkgCustom.netAccommodation, 2050);
    // Restablecemos a 0%
    S.saveChannelCommissionConfig('Guadiana', S.DEFAULT_CHANNEL_COMMISSIONS);
});

test('segments like CO DINAMI, CO LINEAL, GRTANTEO, DIRONLINE are never confused with channels', () => {
    // 1. isSegment identification
    assert.ok(S.isSegment('CO DINAMI'));
    assert.ok(S.isSegment('CO LINEAL'));
    assert.ok(S.isSegment('CORPORATIVO DINAMICO'));
    assert.ok(S.isSegment('CORPORATIVO LINEAL'));
    assert.ok(S.isSegment('DIRONLINE'));
    assert.ok(S.isSegment('DIRECTO OFFLINE'));
    assert.ok(S.isSegment('DIRECTO ONLINE'));
    assert.ok(S.isSegment('GRTANTEO'));
    assert.ok(S.isSegment('GRUPOS'));
    assert.ok(S.isSegment('Grupos'));
    assert.ok(S.isSegment('OTA/AAVV'));

    // Channels are NOT segments
    assert.ok(!S.isSegment('Booking.com'));
    assert.ok(!S.isSegment('BOOKING'));
    assert.ok(!S.isSegment('Expedia'));
    assert.ok(!S.isSegment('Roiback'));
    assert.ok(!S.isSegment('Keytel Phoenix'));

    // 2. formatChannelName returns null for segments
    assert.equal(S.formatChannelName('CO DINAMI'), null);
    assert.equal(S.formatChannelName('CO LINEAL'), null);
    assert.equal(S.formatChannelName('DIRONLINE'), null);
    assert.equal(S.formatChannelName('GRTANTEO'), null);
    assert.equal(S.formatChannelName('GRUPOS'), null);
    assert.equal(S.formatChannelName('OTA/AAVV'), null);

    // Real channels format properly
    assert.equal(S.formatChannelName('BOOKING'), 'Booking.com');
    assert.equal(S.formatChannelName('EXPEDIA'), 'Expedia');
    assert.equal(S.formatChannelName('ROIBACK'), 'Roiback');

    // 3. Parsing reports with only segments does not create fictitious channels
    const reportData = [
        ['Seg.', '', '01/01/26', '02/01/26'],
        ['CO DINAMI', 'Hab', 10, 10],
        ['', 'HABITACION DOBLE', 1000, 1000],
        ['CO LINEAL', 'Hab', 5, 5],
        ['', 'HABITACION DOBLE', 400, 400],
        ['DIRONLINE', 'Hab', 8, 8],
        ['', 'HABITACION DOBLE', 800, 800],
        ['TOTAL GENERAL', 'Hab', 23, 23],
        ['', 'HABITACION DOBLE', 2200, 2200]
    ];
    const report = S.parse(reportData, 'Seg_Standard_2026.xlsx');
    const corpDin = report.years['2026'].segment['CORPORATIVO DINAMICO'];
    assert.ok(corpDin);
    assert.equal(corpDin.rooms[0], 20);
    assert.equal(corpDin.accommodation[0], 2000);
    // Should NOT have created channels for CO DINAMI
    assert.ok(!corpDin.channels || Object.keys(corpDin.channels).length === 0);

    // getSegmentChannels asigna el canal operativo por defecto según Opción A (Empresas Corporativas)
    const channels = S.getSegmentChannels(corpDin, [0]);
    assert.equal(channels.length, 1);
    assert.equal(channels[0].name, 'Empresas Corporativas');
    assert.equal(channels[0].rooms, 20);
    assert.equal(channels[0].accommodation, 2000);

    // 4. Commissions config must NOT contain segments
    const config = S.getChannelCommissionConfig('Guadiana');
    assert.ok(!config['CO DINAMI']);
    assert.ok(!config['CO LINEAL']);
    assert.ok(!config['CORPORATIVO DINAMICO']);
    assert.ok(!config['GRTANTEO']);
    assert.ok(!config['GRUPOS']);
    assert.ok(!config['DIRONLINE']);
    assert.ok(!config['OTA/AAVV']);
    assert.ok(config['Booking.com']);
    assert.ok(config['Roiback']);

    // 5. Aggregate net correctly applies segment fallback when no channel breakdown exists
    const netAgg = S.aggregateNet(report.years['2026'], [0]);
    assert.equal(netAgg.rooms, 46); // 20 + 10 + 16
    assert.equal(netAgg.grossAccommodation, 4400); // 2000 + 800 + 1600
    // Por defecto todas sin comisiones:
    assert.equal(netAgg.totalCommissions, 0);
    assert.equal(netAgg.netAccommodation, 4400);
});

test('Cumbria: Bono Spa is own/direct (0% commission) and Bono Lineal maps gift boxes to Otros', () => {
    // Bono Spa is direct/own -> 0%
    const bonoNet = S.calculateNetMetrics(1000, 10, 'Bono Spa', 'Cumbria');
    assert.equal(bonoNet.commissionPct, 0);
    assert.equal(bonoNet.commissionAmount, 0);
    assert.equal(bonoNet.netAccommodation, 1000);
    assert.equal(bonoNet.netMarginPct, 100);

    // Bono Online segment fallback is also 0%
    const segNet = S.calculateNetMetrics(1000, 10, 'BONO ONLINE', 'Cumbria');
    assert.equal(segNet.commissionPct, 0);
    assert.equal(segNet.commissionAmount, 0);

    // Gift boxes format as real channels under Otros
    assert.equal(S.formatChannelName('SMARTBOX'), 'Smartbox');
    assert.equal(S.formatChannelName('EXMARBOOX'), 'Smartbox');
    assert.equal(S.formatChannelName('WONDERBOX'), 'Wonderbox');
    assert.equal(S.formatChannelName('EGO EXPERIENCIAS'), 'Ego Experiencias');
    assert.equal(S.formatChannelName('EGOEXPERIENCIAS'), 'Ego Experiencias');

    // BONO LINEAL is recognized as segment
    assert.ok(S.isSegment('BONO LINEAL'));
    assert.equal(S.formatChannelName('BONO LINEAL'), null);

    // Por defecto sin comisiones:
    const smartNet = S.calculateNetMetrics(1000, 10, 'Smartbox', 'Cumbria');
    assert.equal(smartNet.commissionPct, 0);
    assert.equal(smartNet.commissionAmount, 0);
    assert.equal(smartNet.netAccommodation, 1000);

    // Si se personaliza con 22%:
    S.saveChannelCommissionConfig('Cumbria', { 'Smartbox': { pct: 22, fixedPerRN: 0 } });
    const smartCustom = S.calculateNetMetrics(1000, 10, 'Smartbox', 'Cumbria');
    assert.equal(smartCustom.commissionPct, 22);
    assert.equal(smartCustom.commissionAmount, 220);
    assert.equal(smartCustom.netAccommodation, 780);
    S.saveChannelCommissionConfig('Cumbria', S.DEFAULT_CHANNEL_COMMISSIONS);
});

test('operational hotel channel-to-segment rules (Guadiana & Cumbria)', () => {
    // 1. Directo Offline
    assert.equal(S.canonical('Teléfono'), 'DIRECTO OFFLINE');
    assert.equal(S.canonical('Email'), 'DIRECTO OFFLINE');
    assert.equal(S.canonical('Correo electrónico'), 'DIRECTO OFFLINE');
    assert.equal(S.canonical('Mostrador'), 'DIRECTO OFFLINE');
    assert.equal(S.canonical('Recepción'), 'DIRECTO OFFLINE');

    // 2. Corporativo Dinámico
    assert.equal(S.canonical('HRS'), 'CORPORATIVO DINAMICO');
    assert.equal(S.canonical('Keytel - Phoenix'), 'CORPORATIVO DINAMICO');
    assert.equal(S.canonical('Keytel GDS'), 'CORPORATIVO DINAMICO');
    assert.equal(S.canonical('SiteMinder GDS'), 'CORPORATIVO DINAMICO');
    assert.equal(S.canonical('Viajes El Corte Inglés'), 'CORPORATIVO DINAMICO');
    assert.equal(S.canonical('World2Meet'), 'CORPORATIVO DINAMICO');

    // 3. Corporativo Lineal
    assert.equal(S.canonical('Tarifas Negociadas'), 'CORPORATIVO LINEAL');
    assert.equal(S.canonical('Empresas'), 'CORPORATIVO LINEAL');

    // 4. Directo Online (Guadiana: Roiback, SynXis, Witbooking; Cumbria: Web Hotel Synergy)
    assert.equal(S.canonical('Roiback'), 'DIRECTO ONLINE');
    assert.equal(S.canonical('SynXis'), 'DIRECTO ONLINE');
    assert.equal(S.canonical('Witbooking'), 'DIRECTO ONLINE');
    assert.equal(S.canonical('WEB HOTEL SYNERGY'), 'DIRECTO ONLINE');
    assert.equal(S.formatChannelName('WEB HOTEL SYNERGY'), 'Web Hotel Synergy');

    // 5. OTA / AAVV
    assert.equal(S.canonical('Booking.com'), 'OTA/AAVV');
    assert.equal(S.canonical('Expedia'), 'OTA/AAVV');

    // 6. TTOO Dinámica
    assert.equal(S.canonical('Hotelbeds'), 'TTOO DINAMICA');
    assert.equal(S.canonical('Serhs Tourism'), 'TTOO DINAMICA');
    assert.equal(S.canonical('Traveltino'), 'TTOO DINAMICA');
    assert.equal(S.canonical('Weekendesk'), 'TTOO DINAMICA');

    // 7. Otros
    assert.equal(S.canonical('Smartbox'), 'OTROS');
    assert.equal(S.canonical('Ego Experiencias'), 'OTROS');
    assert.equal(S.canonical('Wonderbox'), 'OTROS');

    // 8. Grupos
    assert.equal(S.canonical('GRUPO'), 'GRUPOS');
    assert.equal(S.canonical('GRUPO CONFIRMADO'), 'GRUPOS');
    assert.equal(S.canonical('GRUPO TANTEO'), 'GRTANTEO');
});

test('Cumbria and only Cumbria recognizes EMPRESAS as office rental production without lodging', () => {
    assert.equal(S.canonical('EMPRESAS', 'Cumbria'), 'EMPRESAS');
    assert.equal(S.canonical('EMPRESA', 'Cumbria'), 'EMPRESAS');
    assert.equal(S.canonical('EMPRESAS', 'Guadiana'), 'CORPORATIVO LINEAL');
    assert.equal(S.canonical('EMPRESA', 'Guadiana'), 'CORPORATIVO LINEAL');
    assert.ok(S.validSegments.includes('EMPRESAS'));

    const rows = [
        ['Seg.', '', 'Ene.25'],
        ['EMPRESAS', 'Hab', 10],
        ['', 'ALQUILER OFICINA', 1500],
        ['DIRECTO OFFLINE', 'Hab', 20],
        ['', 'HABITACION DOBLE', 2000]
    ];
    const report = S.parse(rows, 'Cumbria_Seg_2025.xlsx', '2025', {}, 'Cumbria');
    const db = {};
    S.merge(db, 'Cumbria', report);

    const empSeg = db.Cumbria[2025].segment.EMPRESAS;
    assert.ok(empSeg, 'EMPRESAS segment exists in Cumbria');
    assert.equal(empSeg.rooms[0], 0, 'EMPRESAS has 0 rooms because they do not lodge');
    assert.equal(empSeg.revenue[0], 1500, 'EMPRESAS has 1500 office production revenue');
    assert.equal(empSeg.accommodation[0], 0, 'EMPRESAS has 0 accommodation revenue');

    const totalAgg = S.aggregate(db.Cumbria[2025], [0]);
    assert.equal(totalAgg.rooms, 20, 'Total hotel rooms only count actual lodging (20 rooms)');
    assert.equal(totalAgg.accommodation, 2000, 'Total accommodation only counts lodging');
    assert.equal(totalAgg.revenue, 3500, 'Total hotel revenue includes office rentals (2000 + 1500)');
    assert.equal(totalAgg.adr, 100, 'ADR is pure accommodation / rooms (2000 / 20 = 100€)');
});

test('Cumbria recognizes both BONO ONLINE and BONO SPA as official distinct segments', () => {
    assert.equal(S.canonical('BONO ONLINE'), 'BONO ONLINE');
    assert.equal(S.canonical('BONO LINE'), 'BONO ONLINE');
    assert.equal(S.canonical('BONO ON LINE'), 'BONO ONLINE');
    assert.equal(S.canonical('BONO SPA'), 'BONO SPA');
    assert.ok(S.validSegments.includes('BONO ONLINE'));
    assert.ok(S.validSegments.includes('BONO SPA'));
});







test('Cumbria parseForecast parses daily segments correctly without segName reference error', () => {
    const rows = [
        ['Seg.', '', '01/01', '02/01'],
        ['EMPRESAS', 'Hab', 5, 5],
        ['', 'ALQUILER OFICINA', 500, 500],
        ['TTOO DINAMICA', 'Hab', 10, 12],
        ['', 'HABITACION DOBLE', 1000, 1200]
    ];
    const report = S.parseForecast(rows, 'Cumbria_Prevision_2026.xlsx', {}, '2026', 'Cumbria');
    assert.ok(report);
    assert.ok(report.segmentData);
    assert.equal(report.segmentData.EMPRESAS.days['2026-01-01'].rooms, 0);
    assert.equal(report.segmentData.EMPRESAS.days['2026-01-01'].revenue, 500);
    assert.equal(report.segmentData['TTOO DINAMICA'].days['2026-01-01'].rooms, 10);
    assert.equal(report.segmentData['TTOO DINAMICA'].days['2026-01-01'].revenue, 1000);
});
