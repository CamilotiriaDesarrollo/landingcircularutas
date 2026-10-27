# Agenda de festivales 2026 — implementación territorial

## Propósito

La pestaña **Agenda** presenta el inventario de festivales de Colombia mediante límites de **departamentos y municipios**, con dos paneles independientes del Mapa de Circuitos y la Constelación. No utiliza puntos ni dibuja conexiones entre eventos.

## Plan ejecutado

1. **Auditoría del Excel.** Se cruzaron las hojas `Festivales` y `Agenda 2026` por `id_evento`: 700 registros únicos. Se revisó `Diccionario` para distinguir días publicados, meses editoriales y fechas por precisar. La hoja `Patrimonio indígena` no se incorporó automáticamente a la agenda pública porque contiene manifestaciones y alertas de acceso que requieren tratamiento diferenciado.
2. **Base de datos publicable.** `client/scripts/generar-agenda-festivales.py` transforma el libro de `Datos de mapa/festivales_colombia_2026_base (1).xlsx` a `client/public/data/festivales2026.json`. Conserva fuente, estado de verificación, categoría, datos del evento, código de departamento y código de municipio. El generador comprueba IDs duplicados y diferencias entre las dos hojas.
3. **Geografía oficial.** `client/scripts/generar-geografia-agenda.py` consulta las capas de departamentos y municipios del **Marco Geoestadístico Nacional del DANE**, publicadas en los servicios de Esri Colombia. Guarda copias GeoJSON simplificadas y con metadatos de procedencia en `client/public/data/agenda_departamentos.geojson` y `client/public/data/agenda_municipios.geojson`. La consulta devolvió 33 polígonos departamentales y 1119 municipales. El servicio original acredita al DANE; su [capa municipal](https://geoservicios.esri.co/arcgis/rest/services/DatosAbiertos/MGN_Municipios/MapServer/0) describe la cobertura y los campos geográficos.
4. **Correspondencia territorial.** Los nombres del Excel se normalizaron y se resolvieron variantes conocidas, como Bogotá, Cartagena, Cali, Mompox y Villa de Leyva. **677 eventos** se vinculan a un polígono municipal. Los **23 restantes** tienen sede múltiple, territorio amplio o municipio impreciso; no reciben una geometría inventada y permanecen consultables en el panel derecho.
5. **Interacción de tres paneles.** El panel izquierdo contiene **Tema, Departamento, Municipio y Fecha** (mes), con un botón destacado para limpiar filtros. El mapa abre en departamentos; elegir uno muestra sus municipios y elegir un municipio resalta su polígono. El panel derecho muestra **tarjetas de festivales desde la vista inicial** y pestañas para cambiar entre eventos pasados, pendientes y todos. Las tarjetas se filtran directamente al elegir departamento o municipio. Cada festival se abre como acordeón con fecha, estado, organizador, acceso, descripción, notas y enlaces a las fuentes. La lista carga 40 tarjetas por lote.
6. **Sincronización y accesibilidad.** Los filtros recalculan los conteos y los tonos del mapa. Los cambios de territorio desde el mapa, los selectores o el panel derecho actualizan los tres paneles. Los polígonos permiten ratón y teclado; los resultados siguen disponibles mediante listas y selectores. Se probaron Bogotá, Medellín, alcance nacional, móvil y el cambio entre las tres pestañas.
7. **Tarjetas de fecha.** La tarjeta cerrada muestra el día en grande, el mes abreviado, el tema y el nombre. Cuando solo se conoce el mes, el día se representa con una raya para evitar inventarlo. El intervalo completo y el estado de verificación se consultan al abrir el acordeón.
8. **Filtros de lectura.** Tema se presenta como selector con acento morado predeterminado y color propio de cada categoría al elegirla. El mes se elige en el panel izquierdo. En el panel derecho, las pestañas `Ya pasaron`, `Pendientes` y `Todos` controlan el estado temporal; `Pendientes` es la vista inicial y la que se restaura al limpiar filtros. Estos filtros actualizan tarjetas y polígonos. Los intervalos con fin anterior a la fecha actual se consideran pasados; los que siguen vigentes o futuros, pendientes. Los meses estimados se clasifican por mes de referencia sin afirmar que el evento ocurrió; los registros sin fecha precisa permanecen en Todos.

## Reglas de las fechas

- **363** eventos tienen día o intervalo publicado. La ficha conserva el estado de verificación, porque una fuente publicada no siempre equivale a confirmación oficial.
- **281** eventos tienen mes estimado. En 31 casos se recupera solo el mes de una ventana sintética del libro. Nunca se muestran sus días 1/último como fecha o duración real.
- **54** eventos tienen únicamente el año. Se muestran como fecha por precisar.
- Dos registros tienen fecha ritual calculada o estimada y se distinguen de una fecha publicada.
- El filtro de mes incluye los intervalos publicados que **atraviesan** el mes elegido, además de los eventos cuyo mes de referencia coincide. Esto permite ver, por ejemplo, un festival que empieza en abril y termina en mayo dentro de ambos meses.

La base es un inventario de fuentes diversas, no una agenda oficial actualizada en tiempo real. Antes de planear una visita debe consultarse la fuente enlazada en cada ficha.

## Regeneración

Desde la raíz del proyecto:

1. `python client/scripts/generar-geografia-agenda.py` para actualizar los polígonos. Utiliza la biblioteca estándar de Python y requiere conexión a los servicios geográficos.
2. `python client/scripts/generar-agenda-festivales.py` para regenerar los eventos. Requiere `openpyxl` y las dos capas GeoJSON del paso anterior.
3. Revisar cobertura territorial, fechas, fuentes y eventos sin municipio único.
4. Ejecutar `npm.cmd run build` en `client` y probar los filtros y la navegación territorial en el navegador.

Los componentes de filtros y tarjetas del proyecto local `002 Desarrollos/4. Plataforma Web Responsiva/plataforma` se usaron como referencia visual. La implementación y sus datos publicables viven por completo dentro de CONECTA.
