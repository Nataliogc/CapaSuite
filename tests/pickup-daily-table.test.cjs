const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const html = fs.readFileSync(require('node:path').join(__dirname, '../AnalisisCompetencia.html'), 'utf8');
const start = html.indexOf('const renderPickupCell = (pickup) => {');
const end = html.indexOf('\n                if (cfg.pickup24h)', start);
assert.ok(start >= 0 && end > start);
const render = new Function('pData', html.slice(start, end) + '; return renderPickupCell;')({ current: { rooms: 27 } });
test('una referencia cero se señala para revisión, sin presentar 27 habitaciones como pickup confirmado', () => {
    const result = render({ available: true, baselineDate: '2026-12-18', baselineRooms: 0, diffRooms: 27 });
    assert.match(result, /Revisar/);
    assert.match(result, /2026-12-18/);
    assert.doesNotMatch(result, /\+27 RN/);
});
test('una captura anterior válida muestra la diferencia y su referencia', () => {
    const result = render({ available: true, baselineDate: '2026-12-18', baselineTime: '12:00', baselineRooms: 20, diffRooms: 7 });
    assert.match(result, /\+7 RN/);
    assert.match(result, /2026-12-18 12:00, 20 hab/);
});
test('última carga sin fecha comparable no se presenta como pickup de un periodo', () => {
    assert.match(render({ available: true, baselineDate: 'Última carga', baselineRooms: 20, diffRooms: 7 }), /Sin captura comparable/);
    assert.match(render(null), /Sin captura comparable/);
});
test('la tabla ofrece pickup de 30 días y su configuración', () => {
    const ui = fs.readFileSync(require('node:path').join(__dirname, '../js/competencia-intelligence-ui.js'), 'utf8');
    assert.match(html, /cfg\.pickup30d.*P\. 30d/);
    assert.match(html, /renderPickupCell\(pData\?\.d30\)/);
    assert.match(ui, /pickup30d: true/);
    assert.match(ui, /key: 'pickup30d'/);
});
