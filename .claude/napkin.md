# Napkin Runbook — CapaSuite

## Curation Rules
- Re-prioritize on every read.
- Keep recurring, high-value notes only.
- Max 10 items per category.
- Each item includes date + "Do instead".
- Nunca claves, tokens ni datos personales: el repo está en GitHub.

## User Directives (máxima prioridad)
1. **[2026-12-31] Mínimo coste de base de datos**
   Do instead: antes de tocar la nube, contar lecturas y escrituras; reutilizar lo ya cargado en `CapaStorage` y no añadir listeners ni descargas completas.
2. **[2026-12-31] Subir versión en cada cambio de la app y decírsela al usuario**
   Do instead: al terminar, ejecutar una sola vez `node tools/bump-version.js` y dar el número de versión en la respuesta.
3. **[2026-12-31] Responder siempre en español**
   Do instead: español en respuestas, textos de la interfaz y avisos.
4. **[2026-12-31] Todos los usuarios ven los mismos datos, según las reglas de su rol**
   Do instead: probar cada cambio de datos también como usuario no administrador y de solo lectura (`isReadOnlyUser()`). Recepción no sube datos de competencia.

## Execution & Validation
1. **[2027-01-02] La batería ya tiene fallos previos (v2.7.170: 261 pasan, 13 fallan)**
   Do instead: ejecutar `node --test tests/*.test.cjs` antes y después, y comparar los nombres de los fallos; solo los nuevos son regresiones. Actualizar esta cifra al arreglarlos.
2. **[2026-12-31] Los tests recortan código de los HTML buscando comentarios y firmas de función**
   Do instead: antes de renombrar o mover una función o un comentario marcador, buscarlo en `tests/` y ajustar el test a la vez.
3. **[2026-12-31] Los scripts sueltos también fallan de base**
   Do instead: para Firebase usar `node tools/test-firebase-optimization.js` (pasa entero). Comparar antes/después en `test-revenue-engine.js`, `validate-final-sync.js`, `test-hotel-switch-suite.js` y `tests/test-pricing-intelligence.js`.
4. **[2027-01-02] Abrir una pantalla no debe guardar ni subir nada**
   Do instead: no llamar a `CapaStorage.setItem` al cargar salvo cambio real; agrupar guardados con `withSingleSnapshotSave` y no hacer `JSON.parse` de `hotel_manager_db_v2` dentro de bucles por día (usar `readManagerDB`). Lo vigila `tests/guardados-innecesarios.test.cjs`.

## Shell & Command Reliability
1. **[2026-12-31] Finales de línea mezclados: casi todos los HTML en CRLF, varios JS en LF**
   Do instead: comprobar con `file <archivo>`, conservar el formato y hacer ediciones puntuales; no reescribir el archivo entero.
2. **[2026-12-31] HTML de hasta 490 KB con el JS dentro**
   Do instead: localizar con `grep -n` y leer solo el tramo con `sed -n`.
3. **[2026-12-31] `bump-version.js` solo renueva `?v=` de una lista fija de scripts**
   Do instead: si cambia un JS o CSS fuera de `scriptsToBust`, actualizar a mano su `?v=` en los HTML. Si el archivo es nuevo, añadirlo también a `STATIC_ASSETS` de `service-worker.js`.

## Domain Behavior Guardrails
1. **[2026-12-31] Guadiana (108 hab.) y Cumbria (59 hab.) son independientes**
   Do instead: filtrar siempre por hotel activo y probar los dos; no mezclar pickup, ocupación, histórico ni competencia.
2. **[2026-12-31] Nunca enviar tarifas a Central automáticamente**
   Do instead: dejar las recomendaciones pendientes de aprobación expresa del usuario.
3. **[2026-12-31] La nube guarda cada módulo por separado y comprimido (`gz1:`)**
   Do instead: usar `encodeCloud`/`decodeCloud` de `js/firebase-auth.js`; mirar `_fieldSync` y descargar solo los campos cuyo hash cambió.
4. **[2026-12-31] Guadiana y Cumbria no son competencia**
   Do instead: excluir ambos de medias y listas de rivales, y respetar `ignored_competitors`.
5. **[2026-12-31] No llamar "EN RANGO" a un precio solo por estar en ±5%**
   Do instead: sin histórico de pickup y con precio distinto de la BAR base, usar `MANTENER — PENDIENTE DE EVALUACIÓN DE DEMANDA`.
6. **[2027-01-02] Los cupos se guardan en `manual_cupos_v1`; la producción solo recibe la marca de completo**
   Do instead: usar `syncCuposToMasterDb`; Nexus Grupos lee `daily_otb[iso].isSoldOut`, así que no quitar esa marca. Las pantallas que muestren cupos deben refrescarse con la clave `manual_cupos_v1`.
7. **[2026-12-31] La bandeja de Expedia se vacía tras importar**
   Do instead: mantener el ciclo de 1 lectura y 1 borrado en `js/expedia-inbox.js`, e importar siempre con `analyze()`.
8. **[2027-01-02] Producción, 360, IA y Personal comparten reglas de cifras en `js/production-groups.js`**
   Do instead: habitaciones, previsión, días, capacidad, comparativa y objetivo se calculan con `getRoomProduction`, `getHotelRooms`, `getOtbRoomRevenue`, `getPeriodDays`, `getHotelCapacity`, `getComparableMonths` y `getBudgetTotals`; no rehacerlos en la página. Las habitaciones salen de `TOTAL_MASTER`, no de sumar conceptos.
