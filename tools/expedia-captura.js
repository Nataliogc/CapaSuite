await (async () => {
  const KEY = 'k_bc52a7b1d77b68a026508297dc23f99f';
  const DB = 'https://capasuite-default-rtdb.europe-west1.firebasedatabase.app';
  let tb = null;
  for (let i = 0; i < 30 && !(tb = document.querySelector('table')); i++) await new Promise(r => setTimeout(r, 1000));
  if (!tb) return 'ERROR: no hay tabla de tarifas (¿sesión caducada?) ' + location.href;
  const R = [...tb.rows];
  const head = [...R[0].cells].slice(1).map(c => c.innerText.replace(/\s+/g, ' ').trim());
  const M = { ene: 0, feb: 1, mar: 2, abr: 3, may: 4, jun: 5, jul: 6, ago: 7, sep: 8, oct: 9, nov: 10, dic: 11 };
  const monOf = s => { const k = (s || '').toLowerCase().replace(/[^a-zé]/g, '').slice(0, 3); return k in M ? M[k] : null; };
  // Fecha REAL de cada columna, leída de su propia cabecera
  const today = new Date();
  let y = null, mo = null, prevDay = null;
  const avisos = [];
  const colDate = head.map((h, i) => {
    const m = h.match(/(\d{1,2})(?:\s+(?:de\s+)?([a-zé]+\.?))?/i);
    if (!m) { avisos.push(`cabecera sin fecha col ${i + 1}: "${h}"`); return null; }
    const day = +m[1];
    const hm = m[2] ? monOf(m[2]) : null;
    if (y === null) {
      if (hm === null) { avisos.push(`primera cabecera sin mes: "${h}"`); return null; }
      mo = hm; y = today.getFullYear(); if (mo < today.getMonth() - 6) y++;
    } else if (hm !== null) {
      if (hm < mo) y++;
      mo = hm;
    } else if (prevDay !== null && day < prevDay) { mo++; if (mo > 11) { mo = 0; y++; } }
    prevDay = day;
    return new Date(y, mo, day, 12);
  });
  const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const byDate = new Map();
  colDate.forEach((d, i) => {
    if (!d) return;
    const k = iso(d);
    if (byDate.has(k)) { avisos.push(`fecha repetida ${k} (columna ignorada: "${head[i]}")`); return; }
    byDate.set(k, i);
  });
  const valid = colDate.filter(Boolean);
  if (!valid.length) return 'ERROR: cabeceras de fecha no reconocidas: ' + head.slice(0, 3).join(' / ');
  const start = new Date(valid[0]); const end = new Date(valid[valid.length - 1]);
  const days = [];
  for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) days.push(new Date(d));
  const huecos = days.filter(d => !byDate.has(iso(d))).map(iso);
  if (huecos.length) avisos.push(`días sin columna en Expedia (se envían como "-"): ${huecos.slice(0, 10).join(', ')}${huecos.length > 10 ? '…' : ''}`);
  const MES = ['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'];
  const DIA = ['dom','lun','mar','mié','jue','vie','sáb'];
  const monthRow = [''], dayRow = [''];
  let prevM = -1;
  days.forEach(d => {
    monthRow.push(d.getMonth() !== prevM ? `${MES[d.getMonth()]} ${d.getFullYear()}` : ''); prevM = d.getMonth();
    dayRow.push(`${DIA[d.getDay()]} ${d.getDate()}`);
  });
  const raros = new Set();
  const conv = full => {
    const all = (full || '').replace(/\s+/g, ' ').trim();
    if (/agotad|cerrad|no disponible|sin disponib|no hay disponib|sold ?out|closed/i.test(all)) return 'S';
    const t = (full || '').split('\n')[0].trim();
    const mm = all.match(/m[ií]n\.?\s*(\d+)/i); if (mm && !/^\d/.test(t)) return 'Min ' + mm[1];
    const num = t.match(/^\d+(?:[.,]\d+)?/);
    if (num) return num[0].replace(',', '.');
    if (all && all !== '-' && all !== '—') raros.add(all.slice(0, 40));
    return '-';
  };
  const rows = [monthRow, dayRow];
  const names = [];
  for (const r of R.slice(1)) {
    let name = r.cells[0].innerText.split('\n')[0].trim();
    if (/^tu alojamiento/i.test(name)) name = 'Your property';
    names.push(name);
    const cells = [...r.cells].slice(1);
    rows.push([name, ...days.map(d => { const i = byDate.get(iso(d)); return i === undefined ? '-' : conv(cells[i] ? cells[i].innerText : ''); })]);
  }
  if (raros.size) avisos.push('textos no reconocidos: ' + [...raros].slice(0, 8).join(' | '));
  const summary = `${days.length} días (${iso(start)} → ${iso(end)}), ${names.length} filas: ${names.join(', ')}`;
  const body = { capturedAt: new Date().toISOString(), source: 'expedia-partner-central', propertyId: new URLSearchParams(location.search).get('propertyId') || '', days: days.length, avisos, payload: JSON.stringify(rows) };
  const res = await fetch(`${DB}/expedia_inbox/${KEY}.json`, { method: 'PUT', body: JSON.stringify(body) });
  return (res.ok ? 'OK enviado a CapaSuite: ' : `ERROR al enviar (${res.status} ${await res.text()}): `) + summary + (avisos.length ? ' · AVISOS: ' + avisos.join(' ; ') : ' · fechas verificadas columna a columna, sin incidencias');
})()
