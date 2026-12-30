# Circulaturas: versión para celular

Notas técnicas de la entrega a la Oficina de Tecnologías de la Información. Diciembre de 2026.

En el teléfono la plataforma funciona sin el mapa interactivo, con una visualización sencilla
(acuerdo de noviembre). El escritorio queda igual: la comparación píxel a píxel a 1440×900 no
muestra diferencias.

## 1. Corte y forma de detección

- **Corte de teléfono:** `max-width: 767px`. Es el mismo corte que ya usaban `tirillaF.css`,
  `mapaCirculacion.css` e `internacionalizacion.css`. Desde 768 px (tabletas) se ve la versión de
  escritorio, como antes.
- **En TypeScript:** el servicio `Pantalla` (`services/pantalla.ts`) expone la señal `esMovil()`.
  La señal sale de `matchMedia('(max-width: 767px)')` y escucha sus cambios. Con ella las
  plantillas eligen qué componente se pinta (`@if (esMovil())`). Así el componente de escritorio
  ni se crea ni se descarga en el teléfono.
- **En CSS:** los ajustes a secciones que ya existían van dentro de `@media (max-width: 767px)`
  en `styles/movil.css`. Las clases nuevas (`cm-*`, `cc-*`, `ag-*`, `vm-*`, `hoja*`,
  `hdr-movil*`, `bco-plegar*`) solo existen en el marcado del teléfono.
- **Cambio de tamaño:** si la ventana cruza el corte (giro de tableta, cambio de tamaño), la
  señal cambia y se monta la vista que corresponde. Se probó 1440 → 390 → 1440 → 768 sin errores.

## 2. Archivos creados y modificados

Todo está bajo `client/`. No se tocaron `scraper/`, `server/`, las funciones de `client/api/` y
`client/funciones/` ni los archivos de datos.

### Creados

| Archivo | Para qué |
|---|---|
| `src/app/services/pantalla.ts` | Detección del teléfono (`CONSULTA_MOVIL`, señal `esMovil`). |
| `src/app/services/estilos-leaflet.ts` | Inserta `leaflet.css` solo en escritorio, antes de la hoja principal para respetar la cascada. Avisa con la señal `listos`. |
| `src/app/services/accesibilidad.ts` | Estado común de alto contraste y tamaño de texto. Lo usan la barra de escritorio y el panel del teléfono. |
| `src/app/services/navegacion.ts` | Vista de la aplicación (portada o Ventana), pestaña del módulo de circulación, entradas del menú del teléfono y desplazamiento a cada sección. |
| `src/app/pages/mapa-circulacion/circuitos.comun.ts` | Tipos y `CIRCUITO_CONFIG` sin Leaflet. Antes vivían en `mapa-circulacion.logica.ts`, que importa Leaflet; el teléfono los necesita sin arrastrar la librería. |
| `src/app/pages/mapa-circulacion/agenda-festivales/agenda-festivales.modelo.ts` | Funciones puras de la Agenda (fechas, colores, filtros por estado y mes, enlaces seguros). Se movieron sin cambios desde el componente de escritorio para compartirlas. |
| `src/app/pages/internacionalizacion/internacionalizacion.modelo.ts` | Lo mismo para la Ventana Internacional: carga del dataset publicado, filtros, agrupación por región, textos de tarjeta. |
| `src/app/pages/circulacion-movil/circulacion-movil.ts/.html` | Módulo de circulación del teléfono: pestañas Circuitos / Constelación / Agenda y recorrido región → circuitos → ficha. |
| `src/app/pages/circulacion-movil/rutas-circuitos.ts` | Pide `rutas_lineas.geojson` una sola vez, al abrir la primera región. Guarda los tramos (distancia, tiempo, vía) y descarta la geometría. |
| `src/app/pages/circulacion-movil/icono-tipo.ts` | Íconos de los seis tipos de circuito (los mismos trazos del panel de escritorio). |
| `src/app/pages/circulacion-movil/constelacion-movil/*` | Constelación en lista: municipios compartidos, cuántos circuitos une cada uno y salto a la ficha. |
| `src/app/pages/circulacion-movil/agenda-movil/*` | Agenda en una columna, filtros en hoja inferior y pestañas en barra inferior. |
| `src/app/components/hoja-inferior/hoja-inferior.ts` | Diálogo que sube desde abajo (`role="dialog"`, `aria-modal`). Atrapa el foco, cierra con Escape y devuelve el foco al botón que lo abrió. |
| `src/app/pages/ventana-movil/*` | Ventana Internacional sin mapa: pestañas Abiertas/Cerrados, filtros plegables, acordeón por región, ficha en hoja inferior y Banco de Conocimiento. |
| `public/images/movil/mapa-oficial-movil.webp` | 900×785, 35 KB. Sale de `identidad-2026/mapa-oficial.webp` (2400×2094, 358 KB). |
| `public/images/movil/normativo_1..6.webp` | 800×450, 15–19 KB cada una. Salen de `circulaturas/normativo_N.png` (1600×900, unos 450 KB cada una). |
| `src/styles/movil.css` | Estilos del teléfono. Se importa al final de `styles.css`. |

### Modificados

| Archivo | Cambio |
|---|---|
| `angular.json` | `leaflet.css` pasa a paquete aparte (`bundleName: "leaflet"`, `inject: false`). Sale de la hoja principal y la carga `EstilosLeaflet` solo en escritorio. |
| `src/styles.css` | Importa `styles/movil.css` al final. |
| `src/app/app.ts`, `app.html` | Usa `Pantalla`, `Navegacion` y `EstilosLeaflet`. La barra de accesibilidad flotante solo se pinta en escritorio. La Ventana elige `app-ventana-movil` o `app-internacionalizacion-page` dentro de `@defer`. |
| `components/accesibilidad-bar/accesibilidad-bar.ts` | Delega en el servicio `Accesibilidad`. La plantilla no cambió. |
| `components/header-mincultura/*` | En el teléfono agrega el botón de accesibilidad, el botón de menú y sus dos paneles. La parte de escritorio no cambió. |
| `pages/home-landing/*` | En el teléfono pinta `app-circulacion-movil` (`@defer on idle`). En escritorio pinta el mapa de siempre cuando `leaflet.css` ya cargó, con una reserva del mismo alto para que nada salte. |
| `pages/mapa-circulacion/mapa-circulacion.logica.ts` | Las definiciones movidas a `circuitos.comun.ts` se reexportan desde aquí; los importadores de escritorio no cambiaron. |
| `pages/mapa-circulacion/agenda-festivales/agenda-festivales.ts` | Usa las funciones de `agenda-festivales.modelo.ts`. Mismo comportamiento. |
| `pages/internacionalizacion/internacionalizacion.ts` | Usa las funciones de `internacionalizacion.modelo.ts`. Mismo comportamiento. |
| `components/banco-conocimiento/*` | En el teléfono las listas de filtro se pliegan bajo un botón «Filtros» con contador. |

Los servicios de datos y los modelos se reutilizan. No hay datos duplicados: el teléfono lee
`circuitosPropuestos`, `GRAFO_CIRCUITOS`, `festivales2026.json` y `eventosInternacionales.json`,
los mismos que el escritorio.

## 3. Teléfono y escritorio, sección por sección

| Sección | Teléfono (≤ 767 px) | Escritorio |
|---|---|---|
| Encabezado | Barra GOV.CO de 44 px que se va al bajar. La barra morada queda fija arriba con dos botones de 44 px: accesibilidad y menú. El menú lista las 9 secciones en dos grupos y lleva a cada una. | Sin cambios. |
| Barra de accesibilidad | No flota sobre el contenido. Sus funciones (alto contraste, aumentar, reducir, restablecer) están en el panel del encabezado, con línea de estado. | Barra flotante de siempre. |
| Mapa de circulación | Sin Leaflet. Lista de 9 regiones con número de circuitos, municipios y barra de composición por tipo. Al tocar una región: circuitos de la región con filtro por tipo (Patrimonio, Libro, Sonoro, Escénico, Mercados, Nodos BICN). Al tocar un circuito: ficha con región y subregión, nodo principal, paradas, total en carro y librería independiente; recorrido como lista ordenada de paradas; entre parada y parada, el tramo con kilómetros, minutos y vía. Los tramos sin vía dicen «Sin conexión vial» y no muestran cifras. Al final, los circuitos que comparten municipio. | Mapa Leaflet de siempre. |
| Constelación | Sin cytoscape ni d3-force. Lista de los 74 municipios compartidos, de más a menos circuitos, con filtro por región. Cada circuito de la lista abre su ficha. | Grafo de siempre. |
| Agenda | Tarjetas en una columna que se despliegan. Filtros (tema, departamento, municipio, mes) en hoja inferior. Pestañas «Ya pasaron / Pendientes / Todos» y botón «Filtros» en una barra pegada abajo, al alcance del pulgar. Sin mapa por departamento. | Sin cambios. |
| Ventana Internacional | Sin mapa. Pestañas Abiertas/Cerrados, filtros plegables (país, tipo, estado, modalidad), acordeón por región y tarjetas. Al tocar una tarjeta se abre la ficha legible en hoja inferior con enlaces al sitio y a la inscripción. | Sin cambios. |
| Banco de Conocimiento | Búsqueda visible. Listas de filtro plegadas bajo «Filtros». Tarjetas en una columna. | Sin cambios. |
| Ecosistema, tirilla, pie | Controles a 44 px. Pie en una columna: se corrigió que `footer.css`, importado después de `tirillaF.css`, pisaba las reglas de teléfono (sangrías de 32 px y línea vertical suelta). | Sin cambios. |
| Imágenes | Versiones de 800–900 px de ancho en WebP. | Las de siempre. |

## 4. Lo que dejó de cargar en el teléfono

### Paquetes de la compilación de producción (`npx ng build`)

| Paquete inicial | Antes | Después |
|---|---|---|
| `main` | 873,86 kB (272,54 kB comprimido) | 473,15 kB (187,48 kB) |
| `styles` | 169,64 kB (26,54 kB) | 187,70 kB (28,75 kB) |
| **Total inicial** | **1,04 MB (299,07 kB)** | **660,85 kB (216,23 kB)** |
| Aviso de presupuesto de 1 MB | Sí, excedido por 43,50 kB | No |

Paquetes diferidos después del cambio:

| Paquete | Tamaño | Lo pide el teléfono |
|---|---|---|
| `cytoscape-esm` | 442,44 kB | No |
| `mapa-circulacion` (mapa de escritorio) | 199,10 kB | No |
| Leaflet (sin nombre) | 149,38 kB | No |
| `leaflet.css` | 11,07 kB | No |
| `index` (d3-force) | 15,60 kB | No |
| `internacionalizacion` (Ventana de escritorio) | 43,53 kB | No |
| `banco-conocimiento` | 92,64 kB | Sí, al llegar al Banco |
| Datos de circuitos (compartido) | 61,56 kB | Sí |
| Datos de eventos internacionales (compartido) | 40,33 kB | Sí, en la Ventana |
| `circulacion-movil` | 39,91 kB | Sí |
| `ventana-movil` | 15,03 kB | Sí, en la Ventana |

Leaflet salió del paquete principal también en escritorio; allí se descarga diferido.

### Descarga medida en un teléfono de 390 px (portada recorrida de arriba abajo)

Medido con Playwright sobre la compilación servida en local, sin compresión del servidor.

| Tipo | Antes | Después |
|---|---|---|
| JavaScript | 853 KB | 564 KB |
| CSS | 166 KB | 183 KB |
| Datos geográficos y JSON | 4.439 KB | 0 KB |
| Imágenes | 3.146 KB | 191 KB |
| Fuentes | 1.174 KB | 1.174 KB |
| **Total** | **9.780 KB** | **2.115 KB** |
| Peticiones a servicios externos de mapas | 13 | 0 |

Abriendo además Constelación y Agenda: 13.077 KB antes, 2.688 KB después; peticiones externas
31 antes, 0 después.

Archivos que el teléfono ya no pide: `municipios_circuitos.geojson` (1.699 KB),
`circuitos.geojson` (1.325 KB), `agenda_municipios.geojson` (1.781 KB),
`agenda_departamentos.geojson` (496 KB), las teselas del mapa base y las imágenes de tamaño
completo. `rutas_lineas.geojson` (1.415 KB) ya no se pide al abrir la portada; se pide una vez,
al abrir la primera región, para leer los tramos.

## 5. Accesibilidad

- **Objetivos táctiles:** auditoría automática a 360 px de todos los botones, enlaces, listas y
  campos de la portada y de la Ventana. Antes: 94 y 87 controles por debajo de 44 px. Después:
  0 y 1. El único es la caja de búsqueda del Banco (42 px de alto), que está dentro de una
  etiqueta de 44 px que también recibe el toque.
- **Contraste (WCAG):** lila sobre blanco 9,1:1; texto secundario `#4a4270` sobre blanco 9,1:1;
  cobalto sobre el fondo lila claro 9,7:1. La pestaña activa usa texto `#241a5c` sobre rosa
  (6,75:1); el lila sobre rosa de escritorio da 4,03:1 y no alcanza en letra pequeña. Los chips
  activos usan fondo teñido con texto oscuro (más de 14:1); los rótulos de tipo están entre
  5,65:1 (Libro) y 9,17:1 (Escénico).
- **Tamaño de texto:** las vistas nuevas usan `rem`, así que «Aumentar texto» las agranda. Con
  el máximo (20 px) no hay desborde horizontal a 360 px en regiones, circuitos, ficha,
  Constelación, Agenda, Ventana ni ficha de convocatoria.
- **Alto contraste:** funciona en el teléfono desde el panel del encabezado. Las tarjetas
  conservan su texto oscuro explícito y los enlaces con forma de botón mantienen un color legible.
- **Teclado y lector de pantalla:** el menú usa `aria-expanded` y `aria-controls`, cierra con
  Escape y devuelve el foco al botón. Las pestañas usan `role="tab"`, `aria-selected` y
  `aria-controls`. Al cambiar de nivel el foco pasa al título del nivel. La hoja inferior
  atrapa el foco (se probaron 14 Tab y Mayús+Tab), cierra con Escape y devuelve el foco. El
  conteo de festivales se anuncia con `aria-live`.
- **Movimiento reducido:** con `prefers-reduced-motion` se quitan la animación de la hoja y los
  giros de los chevrones.
- Las listas desplegables usan letra de 16 px para que el navegador del teléfono no acerque la
  página al tocarlas.

## 6. Cómo ejecutarlo

```bash
cd client
npm ci
npx ng build                    # producción en dist/client/browser
python -m http.server 8080 --directory dist/client/browser
```

Cualquier servidor estático sirve. Se abre en un navegador con ancho entre 360 y 430 px o con la
emulación de dispositivo de las herramientas de desarrollo. `npm start` levanta el modo de
desarrollo; ese modo muestra la capa interna de revisión, que la compilación de producción
excluye.

Verificación hecha con Playwright y Chromium:

- 360×780, 390×844 y 430×932, con emulación móvil y táctil: sin desplazamiento horizontal en
  ninguna pantalla; recorrido región → tipo → ficha → volver; salto de Constelación a ficha;
  hoja de filtros de la Agenda; ficha de la Ventana; filtros del Banco; menú hacia cada sección;
  panel de accesibilidad. Errores de consola: 0.
- Red en el teléfono: ninguna petición a Leaflet, `leaflet.css`, cytoscape ni d3.
- Escritorio 1440×900, antes y después, en inicio, mapa, Constelación, Agenda, Ecosistema, pie y
  Ventana: 0 píxeles distintos (umbral 24/255). En una repetición el selector del Ecosistema
  varió 1 px de alto entre dos cargas de la misma compilación; es ruido de dibujo, no un cambio.
- `npx ng build` y `npx ng build --configuration development` compilan sin errores ni avisos.

## 7. Límites conocidos

1. `rutas_lineas.geojson` pesa 1,45 MB (456 kB comprimido) y el teléfono lo baja completo la
   primera vez que abre una región, solo para leer los tramos. Un archivo derivado solo con los
   tramos pesaría unos 76 kB. No se creó en esta entrega para no cambiar los archivos de datos.
2. Las listas de departamento y municipio de la Agenda en el teléfono muestran solo los
   territorios que tienen festivales. Se arman desde los eventos, sin el geojson del DANE.
3. El recorrido región → circuitos → ficha no crea entradas en el historial. El gesto «atrás»
   del teléfono sale de la página en vez de subir un nivel; para eso está el botón «volver».
4. El buscador del encabezado sigue oculto en el teléfono, como ya lo estaba.
5. El botón «discapacidad visual» de la barra de escritorio no pasó al panel del teléfono: en
   escritorio tampoco tiene acción.
6. El botón del equipo para el extractor de convocatorias no aparece en el teléfono.
7. Al cruzar el corte (giro de tableta o cambio de tamaño) se cambia de vista y se pierde el
   nivel en que estaba el módulo.
8. En escritorio el mapa espera a `leaflet.css` (11 kB). La reserva del mismo alto evita saltos;
   la comparación no mostró cambios visibles.
9. La cabecera de la Ventana y el Banco conservan sus tamaños en píxeles: «Aumentar texto» no
   los agranda, igual que en escritorio.
10. En la ficha del circuito la fila «Librería independiente» solo aparece si hay dato
    (48 de los 88 circuitos no lo tienen).
11. Los festivales con fecha solo de mes muestran «—» en el día, igual que en escritorio.
12. Las tabletas desde 768 px siguen viendo la versión de escritorio.

## 8. Pantallas

Las pantallas de cada sección, antes y después del cambio, están en el documento «Circulaturas en el celular».
