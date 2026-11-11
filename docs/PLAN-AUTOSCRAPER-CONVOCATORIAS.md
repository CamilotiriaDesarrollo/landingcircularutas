# Plan — Auto-scraper de convocatorias internacionales

Documento de diseño para automatizar la detección de nuevas convocatorias de la **Ventana Internacional**, con aprobación humana previa a la publicación.

Estado: **F0–F7 implementadas y verificadas** el 21 de octubre de 2026. El ciclo completo (detectar → aprobar → publicar) corre de punta a punta; la tarea semanal está registrada. Los riesgos del §12 están resueltos salvo donde se indica.

---

## 1. Contexto

### Cómo funciona hoy

```
Excel maestro (curado a mano, viene de una biblioteca SharePoint del Ministerio)
  Ventana internacional/2026_06_02_Base_de_Datos_Internacionalización_2026.xlsx
        │  hoja "Movilidad Internacional"  → 158 becas/residencias/prácticas
        │  hoja "CirculaciónInt."          →  67 eventos/ferias/festivales
        │  hojas "Categorias_Movilidad" y "Categoria_Circula" → vocabularios controlados
        │
        ▼  TRANSCRIPCIÓN MANUAL: limpieza de URLs, seriales de fecha → "27-may.-2026",
           y geocodificación a mano de lat/lng (que NO existen en el Excel)
        │
client/src/data/eventosInternacionales.ts   ← 67 registros embebidos en TypeScript
        │  import estático (React.lazy → chunk aparte)
        ▼
client/src/app/pages/internacionalizacion/   → mapa Leaflet + filtros + acordeón
        │
        ▼  tsc && vite build → client/dist → Vercel (Root Directory = client, 100% estático)
```

La aprobación hoy ya existe, pero vive en el Excel: columna `Se verificó` / `SE VERIFICÓ` (`Si`/`No`) y comentarios con hilo donde el equipo se asigna tareas de revisión.

### El problema

1. **Buscar convocatorias nuevas es trabajo manual.** Las 225 filas apuntan a **190 dominios distintos**, y **176 de ellos aparecen una sola vez**. No hay un puñado de portales que concentre el volumen: alguien está entrando a sitio por sitio.
2. **Publicar exige editar código.** Cada actualización implica tocar un `.ts`, pasar `tsc`, commitear y redesplegar.
3. **La hoja de Movilidad (158 registros, el 70 % de la base) no se publica en ninguna parte.**

### Lo que este plan entrega

Un scraper que corre solo (semanalmente, o a demanda con un botón), detecta convocatorias **nuevas**, y las deja en un Excel de cola con las mismas columnas de la base. Nada llega a la web sin que una persona lo apruebe.

---

## 2. Decisiones ya tomadas

| Decisión | Elegido | Por qué |
|---|---|---|
| **Motor** | Python en `scraper/` | La máquina ya tiene Playwright 1.64 + Chromium descargado, `pandas`, `beautifulsoup4`, `lxml`, `requests`, `pydantic`, `tenacity`, `openpyxl 3.1.5` y `xlsxwriter 3.2.9`. Arranca sin descargas pesadas y queda como CLI que cualquier cosa puede invocar. |
| **Cron** | Task Scheduler de Windows (semanal) | Aprovecha los navegadores ya instalados, alcanza la red interna (`mincultura.gov.co/_api`) y no expone secretos a la nube. Migrable a un `BackgroundService` de la API .NET cuando esté en IIS. |
| **Salida** | Un Excel nuevo por corrida | El maestro **nunca** se modifica en la fase de detección. Tiene `Tabla1`/`Tabla2` con rangos descuadrados, una validación `#REF!` rota, fórmulas volátiles con `TODAY()` y comentarios con tareas asignadas: escribir ahí es pedir una corrupción. |
| **Alcance** | Las dos hojas | Las fuentes agregadoras sirven a ambas; el costo extra es la normalización, que de todos modos hay que escribir. |

### Sin IA en tiempo de ejecución

La extracción es **determinista**: RSS/Atom, WordPress REST, JSON-LD `schema.org`, selectores CSS declarados en YAML y, solo donde el sitio lo exige, Playwright. Ningún LLM, ninguna API key, ningún costo por corrida, y el resultado es reproducible y auditable. El precio de esa decisión: **el scraper va a proponer ruido**, y por eso la cola de aprobación humana no es opcional, es el diseño.

---

## 3. Arquitectura

```
scraper/                                 ← paquete nuevo, no toca client/ ni server/
├── requirements.txt
├── README.md
├── fuentes/
│   ├── agregadores.yaml                 ← Nivel A: portales que publican convocatorias nuevas
│   └── vigilancia.yaml                  ← Nivel B: generado desde el Excel (190 dominios)
├── src/conecta_scraper/
│   ├── cli.py                           ← scrape | vigilar | publicar | diagnostico | fuentes-init
│   ├── config.py                        ← rutas, zona horaria America/Bogota, User-Agent
│   ├── maestro.py                       ← lectura del Excel maestro (contrato del §4)
│   ├── registro.py                      ← carga y validación de fuentes/*.yaml (pydantic)
│   ├── extraccion/
│   │   ├── cascada.py                   ← orquesta el orden de intentos por fuente
│   │   ├── feeds.py                      ← RSS/Atom (feedparser)
│   │   ├── wpjson.py                     ← WordPress REST (/wp-json/wp/v2/posts?after=…&search=…)
│   │   ├── jsonld.py                     ← schema.org Event / EducationalOccupationalProgram
│   │   ├── html.py                       ← selectores CSS declarados (bs4 + lxml)
│   │   └── navegador.py                  ← Playwright, solo para fuentes marcadas js:true
│   ├── normalizar/
│   │   ├── fechas.py                     ← seriales de Excel + texto es/en/pt/fr (dateparser)
│   │   ├── enlaces.py                    ← separa URL / email / teléfono / dirección
│   │   ├── texto.py                      ← trim, tildes, capitalización, colapso de espacios
│   │   ├── vocabulario.py                ← alias → catálogo (hojas 3 y 4 del Excel)
│   │   └── geo.py                        ← lat/lng con caché local (solo al publicar)
│   ├── dedup.py                          ← clave estable + similitud difusa (rapidfuzz)
│   ├── salida/
│   │   ├── excel.py                       ← Excel de cola con validaciones de lista
│   │   └── reporte.py                     ← reporte.md + reporte.json por corrida
│   ├── publicar.py                        ← aprobadas → maestro → dataset del front
│   └── estado.py                          ← estado.json: hashes vistos, ETag, última corrida
├── datos/                                ← ignorado por git
│   ├── estado.json
│   ├── geocache.json
│   └── snapshots/<corrida>/              ← HTML crudo, para auditoría
└── salidas/                              ← ignorado por git
    └── 2026-10-26/
        ├── Convocatorias_nuevas_2026-10-26.xlsx
        ├── reporte.md
        └── reporte.json

scripts/correr_scraper.ps1                ← lo que invoca Task Scheduler
```

### Dos niveles de fuente

El dato que define la arquitectura: **176 de los 190 dominios aparecen una sola vez**. Escribir un adaptador por sitio es imposible de mantener. Por eso el scraper trabaja en dos niveles con objetivos distintos:

**Nivel A — Descubrimiento (agregadores).** Un puñado de portales que publican convocatorias nuevas de forma continua y estructurada. Cada uno con su adaptador declarado en YAML. Es de donde salen las convocatorias que el equipo **todavía no conoce**. (Lista validada en §8.)

**Nivel B — Vigilancia (cola larga).** Los 190 dominios ya registrados en el Excel, en su mayoría organizaciones con una convocatoria anual recurrente. Aquí no se descubre: se **detecta la nueva edición**. La unidad de vigilancia **no es la URL registrada** sino la página de listado que la contiene — ver el riesgo 1 del §12, que es la corrección más importante de este plan. Cascada genérica, en este orden, parando en el primer éxito:

1. `HEAD` con `If-None-Match` / `If-Modified-Since` → si no cambió, no se gasta nada más.
2. `sitemap.xml` con `lastmod` → qué URL del sitio cambió.
3. RSS/Atom → entradas nuevas por fecha.
4. WordPress REST (`/wp-json/wp/v2/posts?after=<última corrida>`) → entradas nuevas en JSON limpio.
5. JSON-LD `schema.org` → `startDate`, `endDate`, `location`, `offers`.
6. Extracción del bloque de contenido principal (`trafilatura`) + hash → cambió el texto de la página.

**Criterio objetivo de "convocatoria nueva"** (sin IA, se cumplen las tres):

- El texto del bloque candidato contiene al menos una palabra de convocatoria: `convocatoria|open call|call for|postula|inscripci|apply|deadline|beca|residenc|fellowship|submission`.
- Se extrae **al menos una fecha futura** respecto al día de la corrida.
- La clave de deduplicación (§6) **no existe** ni en el maestro ni en `estado.json`.

Si no se cumplen las tres, no se reporta. Esto es lo que separa "detectó una convocatoria" de "cambió el banner de cookies".

---

## 4. Contrato de lectura del Excel maestro

Verificado con `openpyxl` sobre el archivo real. **Estos detalles no son cosmética: leerlo mal pierde datos en silencio.**

| Hoja | Fila de encabezado | Filas de datos | Registros | Trampa |
|---|---|---|---|---|
| `Movilidad Internacional` | **2** (la 1 es un título: `A1 = "Matriz de becas, investigación, movilidades y prácticas."`) | 3–160 | **158** | `Tabla1` tiene `ref='A2:P124'`: **omite 36 registros y la columna Q `Se verificó`**. |
| `CirculaciónInt.` | 1 | 2–68 | **67** | `Tabla2` tiene `ref='A1:T137'`: **69 filas fantasma** con solo fórmulas en C y S. |

Reglas de implementación:

- **No usar los `ref` de las tablas.** Recorrer por filas y descartar aquellas sin `Nombre`.
- **Mapear columnas por nombre normalizado** (strip + casefold + sin tildes), nunca por índice. Los encabezados reales traen basura: `'Estado Actual de las Inscripciones '` (espacio final), `'Región Geografica'` (sin tilde), `'Sector '`, `'Fecha límite inscripcion'`, `'Pagina Web'`, `'Estado Automatico'`, y `'Se verificó'` en una hoja contra `'SE VERIFICÓ'` en la otra.
- **Cargar con `data_only=False`.** Las columnas de estado son fórmulas con `TODAY()`: el valor cacheado en el archivo está congelado al último recálculo que hizo Excel. El estado se recalcula en Python.
- Ojo con el nombre de la hoja: es `CirculaciónInt.` — **sin espacio y con punto final**.
- Las dos definiciones de estado son incompatibles entre hojas: Movilidad lo calcula contra `Fecha límite` (cierre de inscripciones); Circulación contra `Fecha inicio`/`Fecha fin` del evento, ignorando su propia `Fecha límite inscripcion`. El scraper usa **siempre la fecha límite de inscripción** y lo documenta en el reporte.

### Lo que el Excel no tiene

- **`lat` / `lng`**: no existen como columna. Los 67 del front se geocodificaron a mano.
- **Monto / moneda**: no hay columna. Los importes están enterrados en texto libre en la descripción.
- **Control interno más allá de `Se verificó`**: no hay aprobado, publicado, revisor ni fecha de registro.

---

## 5. Normalización

Fuente de verdad del vocabulario: las hojas `Categorias_Movilidad` y `Categoria_Circula` del propio Excel (196/200 países, 9 regiones, 21 disciplinas, 4 modalidades, 18 idiomas, 8 categorías de beca, 17 campos de estudio, 7 duraciones, 8 enfoques diferenciales). Se leen en cada corrida: si el equipo añade un valor al catálogo, el scraper lo respeta sin cambiar código.

El estado real de la base está lejos de esos catálogos, y la tabla de alias tiene que absorberlo:

| Campo | Lo que hay hoy | Regla |
|---|---|---|
| Región | 12 valores para 9 del catálogo: `Europa` (55) y `Europa ` (28), `Norteamérica` (8), `América Latina` (5), `América Latina y el Caribe` (3) | Alias → catálogo. `Norteamérica`→`América del Norte`; `América Latina*`→`América del Sur` o `América Central` según el país. |
| Tipo (Movilidad) | **52 valores** para un catálogo de 8; ~45 son texto libre de evento (`Festival`, `Showcase / mercado musical`, …) | Clasificar por palabras clave hacia el catálogo de 8, y conservar el texto original en una columna de control. |
| Modalidad | El catálogo dice `Hibrido` (sin tilde); los datos traen `Híbrido`, `Híbrida`, `Presencial/Híbrida`, `Online` — **ninguno coincide** | Normalizar sin tildes y en minúsculas antes de comparar. |
| Verificado | 3 grafías: `Si` (118), `Sí` (16), `SI` (3) | Canonizar a `Si`/`No`. |
| Edición | Guardado como **texto**, no número | Mantener texto. |
| Enlaces | 29 celdas mezclan email/teléfono/dirección con la URL (`"Email \n jury@bibu.se \n Sitio web \n https://bibu.se/"`); 31 no tienen URL; 7 tienen varias; hay dominios desnudos (`agoracivica.cat`, `bfny.org`) | Extraer **todas** las URLs (regex + el hipervínculo real de la celda, que openpyxl expone aparte), separar email y teléfono a columnas propias, elegir la URL canónica y añadir esquema a los dominios desnudos. |
| Fechas | Seriales de Excel en el maestro; texto libre multiidioma en las páginas scrapeadas | `dateparser` con locales `es, en, pt, fr, it`; rangos (`20-27 feb`) se parten en inicio/fin; si no se puede parsear, la fila va a la cola con `confianza: baja` y la fecha en crudo. |

Las URLs a redes sociales (`instagram.com` ×5, `facebook.com`) y a formularios (`docs.google.com/forms`, `forms.gle`, `typeform.com`, `wufoo.com`, `awardsplatform.com`) **no se vigilan**: no son scrapeables de forma fiable. Se marcan como `no_vigilable` en el registro, con su motivo.

**Geocodificación** (solo necesaria al publicar, no al detectar): caché local `geocache.json` → tabla de centros de país → Nominatim/OSM con User-Agent institucional y 1 petición por segundo. Si no hay resultado, la fila se publica sin coordenadas y el reporte lo dice; no se inventan coordenadas.

---

## 6. Deduplicación

Tres barreras, en orden de costo:

1. **Clave estable**: `dominio_registrable(tldextract) + slug(nombre sin año ni número de edición) + año(fecha límite)`. Sobrevive a cambios de `www.`, de subdominio de postulación y de redacción del número de edición.
2. **Similitud difusa**: `rapidfuzz.token_set_ratio ≥ 90` contra los 225 registros del maestro. Atrapa `"Convocatoria para FETEN 2026, Feria Internacional…"` vs `"FETEN 2026 — Feria Internacional…"`.
3. **`estado.json`**: todo lo ya reportado alguna vez, con su resultado. **Lo rechazado nunca se vuelve a proponer.** Sin esto, cada corrida semanal repite el mismo ruido y el revisor abandona la herramienta en tres semanas.

---

## 7. Salida, aprobación y publicación

### Excel de cola

`scraper/salidas/<fecha>/Convocatorias_nuevas_<fecha>.xlsx`. La cola es una sola hoja, **NUEVAS**, con **las columnas de las dos hojas del maestro** (primero las de Movilidad en su orden, luego las que solo tiene Circulación; las que se llaman igual sin contar tildes ni mayúsculas son una sola, y las que no aplican a la hoja destino de la fila van en gris), para que el publicador las inserte solo. Al principio había una hoja por hoja destino, y la de Circulación salía casi siempre con una o dos filas. Al lado va **PASADAS**: lo que volvió a aparecer pero ya se conocía, con la corrida en que se propuso y lo que se decidió. NUEVAS lleva estas columnas de control al final:

| Columna | Contenido |
|---|---|
| `estado_revision` | `pendiente` / `aprobada` / `rechazada` — con validación de lista desplegable |
| `hoja_destino` | `Movilidad Internacional` / `CirculaciónInt.` — `publicar` inserta la fila en esa hoja; con otro valor, rechaza la fila aprobada |
| `fuente` | nombre de la fuente del registro de YAML |
| `fuente_url` | URL exacta de donde salió |
| `fecha_deteccion` | fecha de la corrida |
| `confianza` | `alta` (JSON-LD o WP REST con fecha parseada) / `media` (selectores) / `baja` (fecha sin parsear o campos faltantes) |
| `campos_faltantes` | lista de campos que el revisor debe completar a mano |
| `hash` | identificador de la fila, para que el publicador la reconozca |
| `nota_scraper` | por qué se propuso (palabra clave que disparó, fecha detectada) |
| `revisor` | quién decidió. **Obligatoria**: `publicar` rechaza las filas `aprobada` que la tengan vacía (DI-GSI-010) |
| `fecha_decision` | cuándo se decidió, en `America/Bogota`. También obligatoria |

Junto al Excel: `reporte.md` legible y `reporte.json` para máquina, con fuente por fuente: consultadas, items encontrados, nuevas, descartadas por duplicado, descartadas por criterio, y errores con su causa.

### Aprobación

La persona abre el Excel y pone `aprobada` o `rechazada` en cada fila. Es el mismo gesto que ya hacen con `SE VERIFICÓ`. Puede además corregir cualquier celda: el publicador respeta lo que quedó escrito en el Excel, no lo que el scraper había detectado.

### Publicación — `python -m conecta_scraper publicar`

1. **Respalda el maestro** a `Ventana internacional/respaldos/maestro_<fecha-hora>.xlsx`. Siempre, antes de cualquier escritura.
2. Lee solo las filas `aprobada`. `pendiente` y `rechazada` se ignoran (y quedan registradas en `estado.json` para no volver a proponerlas).
3. Inserta las filas en la hoja destino del maestro, **sin tocar** fórmulas, validaciones, tablas ni comentarios: escribe por debajo del último registro y extiende el `ref` de la tabla.
4. Geocodifica lo nuevo y regenera el dataset del front.
5. Deja el resultado en el working tree, **sin commitear**: el commit y el despliegue los decide una persona.

### Dataset del front: pasar de `.ts` a JSON — **HECHO**

Era una recomendación cuando el dataset vivía como array literal dentro del `.ts` de la página. Ya está implementado: `publicar` escribe `client/public/data/eventosInternacionales.json` y la Ventana Internacional lo lee con `fetch` (`RUTA_DATASET` en `pages/internacionalizacion/internacionalizacion.ts`), con el array embebido en `src/app/data/eventosInternacionales.ts` como respaldo si el JSON no está. Publicar ya no exige compilar.

Ese `.ts` embebido conserva además las 67 coordenadas geocodificadas a mano, de donde `publicar` siembra `geocache.json`. Su ruta cambió con la migración a Angular (`src/data/` → `src/app/data/`) y el publicador la buscaba donde ya no estaba, fallando en silencio; por eso ahora se prueban varias ubicaciones conocidas y, si no encuentra ninguna, avisa (ver `config.CANDIDATOS_DATASET_TS` y el fix `4406294`).

**Ya no hay dos frontales.** Mientras se portaba, convivieron `client/` (React) y `client-angular/`; la migración terminó y Angular reemplazó a React, así que hay un solo destino: `client/public/data/eventosInternacionales.json`. Ver riesgo 6, cerrado.

Tres cosas de la página que el publicador tiene que respetar o va a romper algo (son reales, están en el código hoy):

- `COUNTRY_CENTERS` (`eventosInternacionales.ts:1560`) cubre **21 países**. Un país nuevo sin entrada cae al encuadre mundial. El publicador debe añadir la entrada al geocodificar.
- `REGION_COLORS` (`:1550`) tiene 7 regiones y el acceso usa `?? '#7C3AED'`: una región fuera de catálogo se pinta violeta **en silencio**. El publicador debe fallar ruidosamente si la región no está en el catálogo.
- `InternacionalizacionPage.tsx:201` filtra el enlace con `ev.web?.startsWith('http')`. Una URL sucia (o un blob con email) **no renderiza el enlace**. De ahí que `normalizar/enlaces.py` sea obligatorio, no cosmético.

---

## 8. Registro de fuentes — Nivel A

Validado el 21 de octubre de 2026 con peticiones reales (status, content-type, bytes, claves del JSON, selectores observados y `robots.txt` de cada dominio). **No existe un agregador único iberoamericano**: hay que combinar tres capas.

### Capa 1 — Alto rendimiento (de aquí salen las convocatorias que el equipo no conoce)

| Fuente | URL del listado | Acceso | Volumen verificado | Hoja |
|---|---|---|---|---|
| **Res Artis — Open Calls** | `resartis.org/open-calls/` | HTML estático | **~300 convocatorias en una sola petición**, sin paginación. Selectores estables (`div.grid__item.postcard`, `h2.card__title a`, `dt`); el `<dt>` trae Deadline y Country juntos separados por `<br/>`. La extracción más trivial de todas. | Movilidad |
| **On the Move — Deadlines** | `on-the-move.org/news/deadlines` | HTML estático (Drupal 10) | 54–76 items en una carga. Cada tarjeta trae `<time datetime="2026-10-26T12:00:00Z">`: **fecha límite en ISO8601, sin parsear texto**. Agrupa por 8 tipos (Residencies, Fellowships, Competitions & Awards, Project funding, Training, Meeting & Networking…) que dan la columna `Tipo` sin inferir nada. | Movilidad |
| **ArteInformado — Premios** | `arteinformado.com/agenda/premios/premios-0_3` | HTML estático | 33 fichas por índice. URL `/agenda/f/<slug>-<id>`: el **id numérico es clave estable** para deduplicar. **En español**, fuerte en España y América Latina. | Circulación |
| **ArteInformado — Becas** | `arteinformado.com/agenda/formacion/becas-0_15` | HTML estático | 33 fichas, mismo extractor, solo cambia la semilla. Añadir también `formacion-congresos-0_11` para los congresos. | Movilidad |
| **ASEF culture360** | `culture360.asef.org/opportunities/` | HTML estático | 32 por página, `?page=1..3`. Eje Asia–Europa, poco cubierto por el resto. | ambas |
| **Artist Communities Alliance** | `artistcommunities.org/directory/open-calls` | HTML estático | ~103 | Movilidad |
| **Festhome — Industry Events** | `festhome.com/industry_events/...` | HTML estático | Mercados, ferias, labs y pitchings con fecha límite | Circulación |

### Capa 2 — APIs JSON oficiales (las más robustas de mantener)

| Fuente | Endpoint | Nota |
|---|---|---|
| **BDNS — Subvenciones de España** | `infosubvenciones.es/bdnstrans/api/convocatorias/busqueda?page=0&pageSize=&descripcion=cultura&descripcionTipoBusqueda=1` | JSON paginado oficial del Estado. Filtrable por texto. La fuente más estable del conjunto. |
| **Campus France — Campus Bourses** | `bourses-api.campusfrance.org/sgetgrants/es` | API JSON no documentada, ~378 becas, **responde en español** |
| **DAAD — base de datos de becas** | datasets JS estáticos bajo `www2.daad.de/.../scholarship-database/` | ~503 programas |
| **EACEA — Erasmus Mundus** | `eacea.ec.europa.eu/scholarships/erasmus-mundus-catalogue_en?page=0` | 218 másteres, paginado |
| **The Events Calendar** (hallazgo genérico) | `<sitio>/wp-json/tribe/events/v1/events` | Muchos sitios culturales WordPress usan este plugin y exponen sus eventos en JSON limpio. **Vale la pena probarlo en los 190 dominios de la cola larga**, no solo en los agregadores. |

### Capa 3 — Institucionales y redes sectoriales (1–6 convocatorias por ciclo; se vigilan por cambio, no por volumen)

- **Programas iberoamericanos** (casi todos WordPress con REST y/o RSS vivos): Ibermúsicas, Ibermedia, Ibercultura Viva, Iberbibliotecas, Ibermuseos, SEGIB, Iberescena (API Strapi en `cms.iberescena.org/api/noticias`).
- **Cooperación y fundaciones**: OEI `/becas/`, AECID, AC/E (PICE Movilidad / Visitantes / Residencias), `cultura.gob.es`, Casa de América (RSS), Fundación Carolina (wp-json), Fundación Botín (wp-json), Fulbright Colombia (wp-json), Idartes.
- **Redes sectoriales**: ICOM (wp-json, 737 noticias), ASSITEJ (wp-json), Trans Europe Halles, TransArtists, Pro Helvetia, Mondriaan Fonds, Aerowaves (RSS), Sunny Side of the Doc (wp-json `call_for_projects`), CuratorSpace, ArtRabbit, CallForCurators, Movibeta (JSON-LD).

### Descartadas, con motivo

| Fuente | Motivo |
|---|---|
| APC Colombia | `/convocatorias` redirige a licitaciones públicas, no a convocatorias culturales |
| Mercosur Cultural | El sitio sirve contenido de plantilla demo |
| Iberartesanías | Wix sin feed ni API |
| Banrepcultural | Radware Bot Manager con captcha |
| OEA / OAS | Bloqueo; además las 7 filas del maestro apuntan a PDF bajo `/PAEC/2025/` |
| FilmFreeway | Exige navegador y 18 páginas; revisar términos de uso antes de tocarlo |
| e-flux, ArtConnect, Creative Europe (`culture.ec.europa.eu/calls`), Fulbright Scholars, Becas Santander, Study in Italy, ICETEX, Colfuturo | Renderizado en cliente: solo con Playwright |
| **Mincultura — Portafolio de Estímulos** | App Angular (`estimulos.mincultura.gov.co`): requiere Playwright. Vale el esfuerzo por ser la fuente propia del Ministerio. |
| Ventana Sur | No se pudo verificar el dominio oficial |

### Avisos operativos que condicionan la implementación

- **OEI y AECID bloquean por `robots.txt` a `ClaudeBot`, `GPTBot` y `anthropic-ai`, pero permiten `User-agent: *`.** El scraper **debe** identificarse con su propio User-Agent institucional; usar un UA de crawler de IA lo deja fuera de dos fuentes obligatorias.
- **ArteInformado**: `robots.txt` prohíbe los parámetros `?countryID=` y `?edicion=`. Usar solo rutas limpias.
- **iberculturaviva.org**: `Disallow: /wp-json/` y `Crawl-delay: 60`. Usar el RSS de categoría (`/category/editais/feed/`), verificado.
- **sunnysideofthedoc.com**: `robots.txt` prohíbe `/wp-json/` aunque el endpoint responda. No usarlo.

### Rendimiento real del Nivel A (corrida completa, 21 fuentes)

| Fuente | Items | Nuevos | Nota |
|---|---|---|---|
| Res Artis | 300 | 60 | Recortado por el tope de 60/fuente |
| On the Move | 75 | 55 | Fecha límite en `<time datetime>` ISO |
| ArteInformado — premios | 10 | 8 | 10 por página; hay 7 páginas sin explorar |
| ArteInformado — becas | 10 | 5 | |
| ASEF culture360 | 16 | 6 | |
| ICOM | 30 | 0–3 | El contenido vive en `/wp/v2/news`, no en `posts` |
| ASSITEJ | 30 | 2 | |
| Fulbright Colombia · Ibermuseos · SEGIB · Casa de América | 10–30 | 1 cada una | Bajo volumen, como se esperaba |
| Ibercultura Viva · Fundación Carolina · Fundación Botín · Aerowaves | 10–30 | 0 | Extraen bien; esa semana no había nada nuevo |
| **Total** | **~700** | **140** | |

**Desactivadas con motivo**, en vez de dejarlas gastando peticiones cada semana:

- **BDNS** y **Campus France**: sus listados traen 50 y 378 convocatorias pero **ninguna fecha límite** (solo fecha de publicación), así que el criterio de novedad las descarta todas. Usarlas exige pedir el detalle de cada ítem: una petición por convocatoria. Además el filtro `descripcion=cultura` de la BDNS trae decretos agrícolas.
- **Iberbibliotecas**: su `robots.txt` bloquea `/wp-json/` **y** el feed.
- **Artist Communities** e **Ibermúsicas**: `ReadTimeout` sostenido. Quedan activas; el detector de fuente muerta las marcará si siguen calladas dos corridas.

### Qué tan vigilable es la cola larga (los **190** dominios, sondeados de verdad)

| Vía detectada | Dominios | Lectura |
|---|---|---|
| RSS/Atom con entradas reales | **68 (36 %)** | La vía más productiva, y la que ya trae fechas |
| `sitemap.xml` | 32 (17 %) | Sirve para saber qué cambió, no para extraer |
| WordPress REST | 13 (7 %) | Varios solo responden en `/pages`, no en `/posts` |
| HTML con página de listado | 8 (4 %) | |
| **No vigilable** | 46 (24 %) | Redes sociales, formularios, robots que lo prohíben, o sin listado identificable |
| Sin clasificar | 23 (12 %) | Caídos o con timeout en el sondeo |

**121 de 190 dominios son extraíbles** y **89 tienen página de listado** identificada. El umbral que el propio plan fijó para que el Nivel B valiera la pena era ~40: se supera con holgura. Primera corrida real de Nivel B sobre 25 dominios: 4 convocatorias nuevas, 142 descartes, 2 errores — rendimiento bajo por diseño, porque el Nivel B no descubre: detecta la edición siguiente de lo ya registrado.

---

## 9. Disparadores

### Cron semanal (lo que se implementa ahora)

`scripts/correr_scraper.ps1`, registrado en Task Scheduler: **lunes 06:00 America/Bogota**, con la máquina encendida como condición. El script activa el entorno, corre `python -m conecta_scraper scrape --ambas-hojas`, y al terminar deja la carpeta de la corrida y escribe una línea en `scraper/datos/corridas.log`.

Guardarraíles del job: un **lock file** (dos corridas simultáneas no se pisan), `timeout` global, y código de salida distinto de cero si alguna fuente crítica falló, para que el Task Scheduler lo marque como fallido y quede visible.

### Botón en la Ventana Internacional

Va en la barra de filtros existente (`InternacionalizacionPage.tsx:378-450`), reusando el estilo de `int-clear-btn` y el patrón de botón deshabilitado durante la operación.

- `POST /api/internacional/scrape` → nuevo `ConvocatoriasController` en la API .NET (`server/Controllers/`), con un `IScraperService` registrado en `Program.cs` igual que `ISistemasService`. Lanza el proceso Python, responde `202 Accepted` con un id de corrida.
- `GET /api/internacional/corridas/{id}` → estado, progreso y ruta del Excel resultante.

**Lo que hay que decir con claridad:** el botón solo funciona donde la API .NET esté corriendo. Hoy la API **no está desplegada en ninguna parte** y Vercel sirve únicamente el `client/` estático: en producción el botón no tendría a quién llamar. Por eso:

- Fase 1: el botón se muestra solo con `import.meta.env.DEV` (el proyecto ya usa ese gate en `client/src/App.tsx:11`), o detrás de una bandera. Sirve en local y en intranet.
- Fase 2: cuando la API .NET esté en IIS **y exista autenticación LDAP**, se habilita en producción. Un endpoint que dispara un proceso del servidor sin autenticación no se publica.

---

## 10. Guardarraíles, trazabilidad y límites

- **`robots.txt` siempre**, antes de cada dominio. Una fuente que lo prohíbe se marca `bloqueada_por_robots` en el reporte y no se vuelve a consultar.
- **1 petición por segundo y por dominio**, timeouts de 20 s, reintentos con backoff (`tenacity`), máximo 3.
- **User-Agent identificable**: `MinCulturas-CONECTA/1.0 (+correo de contacto institucional)`. Si alguien quiere que paremos, tiene a quién escribir.
- **Trazabilidad (DI-GSI-010)**: cada corrida registra fecha/hora, fuente, URL, resultado y error. Los `snapshots/` guardan el HTML crudo de lo que se reportó, para poder auditar después por qué el scraper dijo lo que dijo.
- **Detección de selector roto**: una fuente de Nivel A que devuelve 0 resultados en dos corridas seguidas se marca `revisar` en el reporte. Sin esto, una fuente muerta parece una semana tranquila.
- **Idempotencia**: la misma corrida dos veces no duplica nada (`estado.json` + hash de fila).
- **Zona horaria explícita** `America/Bogota` en todo cálculo de "futuro" y en los nombres de archivo.
- **Archivo abierto en Excel**: si el maestro está bloqueado (`~$*.xlsx` presente), `publicar` aborta con un mensaje claro en vez de fallar a medias.
- **Encoding de la salida estándar**: `utf-8` forzado en el CLI y en el `.ps1`. No es cosmético: bajo Task Scheduler la consola es ANSI y el proceso muere antes de empezar (riesgo 2).
- **`.gitignore`**: añadir `scraper/datos/`, `scraper/salidas/`, `Ventana internacional/respaldos/` y `~$*.xlsx`. Hoy el `.gitignore` no cubre ninguna carpeta de datos, y `Datos de mapa/` ya lleva 20 MB y dos lock files de Excel sin versionar: un `git add .` distraído los sube.

### Cómo sabremos si sirve

Se mide en el `reporte.json` de cada corrida y se revisa al mes:

- **Precisión** = aprobadas / propuestas. Meta ≥ 50 % tras dos corridas de calibración. Por debajo de 25 % sostenido, el scraper le está creando trabajo al revisor en vez de quitárselo, y hay que recortar fuentes.
- **Convocatorias nuevas aprobadas por mes**, contra las que el equipo encontraba a mano.
- **Minutos de revisión por corrida.** Si pasa de ~30, la cola es demasiado ruidosa.

---

## 11. Fases de implementación

| Fase | Qué se entrega | Verificación |
|---|---|---|
| **F0** ✅ | `scraper/` con `requirements.txt` y configuración. Commiteado en `b175b28`. | `python -m conecta_scraper diagnostico` corre y lista el entorno — **pero solo con `PYTHONIOENCODING=utf-8`**: ver riesgo 2. |
| **F1** ✅ | `maestro.py` + `normalizar/`: lee el Excel y las 225 filas con el contrato del §4. Commiteado en `b175b28`. | `diagnostico` reporta 158 + 67 registros y los 16 catálogos. |
| **F2** ⚠️ | `sondeo.py` + `vigilancia.yaml` con los 190 dominios. Commiteado en `b175b28`, **incompleto**. | 177 de 190 dominios siguen en `acceso: desconocido` (se corrió con `--limite`) y el detector acepta feeds vacíos: riesgos 3 y 4. |
| **F2.1** | Corregir lo anterior antes de seguir: encoding del CLI, `_parece_feed` y la detección wp-json con listas vacías, sondeo completo de los 190, y la **página de listado** como unidad de vigilancia en lugar de la URL registrada. | El reparto de `acceso` no deja `desconocido`; cada dominio tiene `url_listado` o `no_vigilable` con motivo; el sondeo no clasifica como fuente nada que devuelva 0 items. |
| **F3** ✅ | Cascada de extracción (`extraccion/`) + Nivel A (`fuentes/agregadores.yaml`, 21 fuentes). | Corrida real: Res Artis **300 items → 60 nuevos**, On the Move **75 → 55**. 115/115 con fecha límite futura correcta, 91 con país traducido del inglés; los 24 de confianza baja son justo los que les falta país. Descartes: 82 duplicados, 71 sin fecha futura, 19 repetidos en la corrida. |
| **F4** ✅ | Excel de cola + `reporte.md` / `reporte.json`. | Abre sin advertencias; 17 columnas del maestro en su orden + 12 de control; desplegable `pendiente/aprobada/rechazada` en `R2:R316`; hoja oculta `_corrida` con el hash del maestro. |
| **F5** ✅ | `publicar` + dataset de los dos frontales. | Contra una **copia** del maestro: respaldo, +2 filas en la 161, `origen` = 158 `manual` + 2 `scraper`, y los dos JSON idénticos con 67 eventos y 67 con coordenadas (las 69 geocodificadas a mano se recuperaron del `.ts`, no se volvieron a pedir). Se verificaron los tres guardarraíles: aborta sin `revisor`, omite lo ya publicado y aborta si el maestro cambió. |
| **F6** ✅ | `scripts/correr_scraper.ps1` + tarea `CONECTA - Scraper convocatorias internacionales`. | Ejecución manual: `EXIT=0`, log UTF-8 en `scraper/datos/logs/`. Tarea registrada: lunes 06:00 −05:00, `StartWhenAvailable`, límite 3 h, una sola instancia. |
| **F7** ✅ | `ConvocatoriasController` + `ScraperService` en la API .NET, y el botón tras el gate `import.meta.env.DEV`. | `dotnet build` limpio (0 warnings con `TreatWarningsAsErrors`); `tsc`, ESLint, Prettier y `vite build` en verde. |

**F2.1 va primero**: sin el arreglo de encoding la corrida semanal no arranca, y sin cambiar la unidad de vigilancia el Nivel B gasta 190 peticiones por semana para no encontrar nada. Después, F3–F5 son la línea crítica: con eso el ciclo detectar → aprobar → publicar ya funciona a mano. F6 lo automatiza y F7 es comodidad.

---

## 12. Riesgos

Revisión adversarial del 21 de octubre de 2026, contrastada contra el código. Ordenados por severidad; cada uno con el arreglo mínimo.

**Los 11 riesgos están resueltos en el código**, más 12 defectos que encontró una segunda revisión adversarial sobre la implementación terminada. Los que quedan abiertos, y son decisión del equipo y no del código:

- **La línea base de la métrica** (riesgo 10): el maestro ya tiene `fecha_registro` y `origen`, y las 225 filas existentes quedaron como `origen=manual`. Falta que alguien cuente cuántas convocatorias añadió el equipo en los últimos 3 meses y lo escriba aquí.
- **El botón en producción** (riesgo 11): queda tras el gate de desarrollo hasta que haya LDAP/SSO y Ethical Hacking.
- **Dónde vive el maestro**: sigue siendo un archivo local sacado de SharePoint. Mientras no se resuelva, lo que `publicar` escribe no llega al archivo del equipo sin que una persona lo suba.

### Bloqueantes

**1. El Nivel B, tal como está definido, vigila la convocatoria del año pasado — no encuentra la del próximo.**
Medido sobre las 218 URLs del maestro: **105 son enlaces profundos a UNA convocatoria concreta** y 113 son home pages o dominios desnudos. Ninguno de los dos modos produce convocatorias nuevas. La edición siguiente se publica en **otra URL**: el maestro registra `30diasenbici.com/convocatoria-del-i-concurso-de-relatos-cortos.../`, y el II Concurso existe en el feed del sitio con otra ruta — vigilar con ETag o hash la URL del I Concurso no lo habría encontrado nunca. Igual con las 7 filas de OAS, que apuntan a PDF bajo `/PAEC/2025/`. Y de 24 enlaces muestreados, **6 ya dan 404 y 1 da 403**.
*Arreglo:* cambiar la unidad de vigilancia: no la URL registrada, sino **la página de listado que la contiene** (`oas.org/es/becas/`, `tabakalera.eus/es/convocatorias`, el feed del sitio). Derivarla una vez por recorte de ruta y guardarla como `url_listado` en `vigilancia.yaml`; lo que no tenga listado identificable se marca `no_vigilable` en vez de vigilarse por hash. Quitar el paso de hash de contenido para enlaces profundos: no distingue una convocatoria de un 404. **Subproducto que sí vale:** una hoja `enlaces_rotos` con los 404/403 detectados — arregla datos reales del maestro en vez de especular convocatorias.

**2. El CLI muere por encoding bajo Task Scheduler.**
Reproducido: `python -m conecta_scraper diagnostico` con la consola en cp1252 revienta en `cli.py:22` con `UnicodeEncodeError: 'charmap' codec can't encode characters in position 0-1` al imprimir caracteres de caja (`──`). Task Scheduler lanza el proceso **no interactivo con la codificación ANSI del sistema**: la corrida semanal moriría antes de hacer nada, con código de salida distinto de cero y sin diagnóstico útil. Con `PYTHONIOENCODING=utf-8` funciona y lee las 225 filas.
*Arreglo:* `sys.stdout.reconfigure(encoding='utf-8', errors='replace')` al entrar en `main()` de `scraper/src/conecta_scraper/cli.py`; `chcp 65001` y `$env:PYTHONIOENCODING='utf-8'` en `scripts/correr_scraper.ps1`; y log de corrida a archivo con `encoding='utf-8'` explícito, nunca con el default de la plataforma.

### Altas

**3. El sondeo acepta fuentes mudas como válidas.**
`sondeo.py:_parece_feed()` solo comprueba que el documento contenga `<rss`, `<feed` o `<rdf:rdf` en los primeros 2000 caracteres, **sin exigir una sola entrada**; y la detección de WordPress acepta `isinstance(datos, list)`, lo que incluye `[]`. Resultado: dominios clasificados como fuente válida que no van a reportar nada nunca. Comprobado en vivo: `a2imindieweek.org/feed/` queda como `acceso: feed` y devuelve cero items.
*Arreglo:* exigir al menos un `<item>`/`<entry>` y al menos un elemento en el JSON; clasificar el resto como `feed_vacio` / `wpjson_vacio`; probar `wp/v2/pages` antes de rendirse (dos dominios del sondeo tienen el contenido en páginas, no en posts).

**4. El Nivel B está configurado al 7 %.**
`scraper/fuentes/vigilancia.yaml` tiene 190 dominios, pero el reparto real de `acceso` es: **177 `desconocido`**, 7 `feed`, 3 `no_vigilable`, 2 `html`, 1 `sitemap`. El sondeo se corrió con `--limite`: solo 13 dominios están clasificados, así que el Nivel B todavía no puede ejecutarse.
*Arreglo:* correr el sondeo completo (190 dominios a 1 req/s ≈ 30 min, una sola vez) **antes** de prometer Nivel B, y decidir con el reparto real: si quedan menos de ~40 dominios con feed/wp-json/sitemap útil, recortar la fase a esos y decirlo.

**5. Publicar rompe el mapa en silencio.**
`REGION_COLORS` (`eventosInternacionales.ts:1550`) tiene 7 regiones y el maestro trae 12; el fallback de las líneas 131, 345 y 466 es `?? '#7C3AED'`, que **es exactamente el color de Europa**: `Norteamérica` (8 filas), `Internacional` (8), `América Latina` (5), `América Latina y el Caribe` (3) y `Online` (1) quedarían **indistinguibles de Europa** en el mapa y en la leyenda. `COUNTRY_CENTERS` tiene 21 países y el maestro trae 39: 18 sin coordenadas, que afectan a 64 filas. Y hay 5 «países» que no son lugares y que Nominatim nunca va a geocodificar: `A distancia`, `Internacional`, `Rotativo`, `Europa (rotativo)`, `Reino Unido y Francia`.
*Arreglo:* `publicar` **aborta ruidosamente** si una región no está en el catálogo de 9; escribe la entrada nueva en `COUNTRY_CENTERS` al geocodificar; y se añade al modelo un campo `ambito` (`pais` | `remoto` | `rotativo` | `multipais`) para que la página liste sin pin lo que no tiene lugar, en vez de mandarlo al encuadre mundial.

**6. Hay dos frontales con el dataset duplicado.** — **CERRADO.**
Era real mientras el port estaba en curso: `client/` (React) y `client-angular/` tenían cada uno su Ventana Internacional y su copia del dataset, y publicar en uno solo dejaba al otro con datos viejos.
*Cómo se cerró:* la migración a Angular terminó y reemplazó al cliente React. Queda un solo `client/`, y `DATASETS_FRONT` en `config.py` tiene una sola ruta. El riesgo desaparece por construcción: ya no hay dos copias que puedan desincronizarse.

**7. La aprobación no deja rastro de quién aprobó: incumple DI-GSI-010.**
El lineamiento exige trazabilidad con fecha/hora, IP, **usuario** y tipo de mensaje. Hoy la decisión más auditable de todo el sistema —quién autorizó publicar una convocatoria en un portal del Ministerio— es una celda de Excel que cualquiera con el archivo puede cambiar sin registro.
*Arreglo:* columnas `revisor` y `fecha_decision` obligatorias en el Excel de cola, y `publicar` **rechaza** las filas `aprobada` que las tengan vacías. Cada decisión se vuelca a `decisiones.jsonl` (hash de fila, decisión, revisor, fecha/hora en America/Bogota, usuario del SO) como registro append-only, que es lo que después se mapea a la tabla de auditoría en SQL Server. Documentar explícitamente que la IP no se registra porque todavía no hay endpoint autenticado, en vez de dejar el requisito sin mencionar.

**8. La memoria de lo ya rechazado vive en una carpeta ignorada por git y sin respaldo.**
`estado.json` está en `scraper/datos/`, que el `.gitignore` excluye. Es lo único que impide volver a proponer lo mismo cada semana. Hoy existiría en un solo portátil, sin versionar, sin respaldo y sin escritura atómica: un corte a mitad de escritura, o formatear la máquina, y la corrida siguiente ve **las 225 filas como nuevas** de golpe.
*Arreglo:* separar dos cosas que hoy son una. (a) Caché desechable —ETag, snapshots, geocache— sigue en `scraper/datos/`, ignorada. (b) `decisiones.jsonl` **sí se versiona** (o vive junto al maestro en SharePoint), porque es registro de aprobaciones, no caché. Escribir siempre a temporal + `os.replace`, conservando la generación anterior.

### Medias

**9. No hay maestro de pruebas ni simulacro.**
DI-GSI-010 exige separar desarrollo/pruebas/producción, y la verificación de F5 escribiría contra el único maestro real — el que tiene las tablas descuadradas, la validación `#REF!` y los comentarios con tareas asignadas. Que el equipo deja Excel abiertos está comprobado: hay dos lock files sueltos en `Datos de mapa/`. Y de fondo: el maestro viene de SharePoint y la copia local no está sincronizada, así que lo que se escriba **no llega al archivo del equipo**.
*Arreglo:* (1) opción `--maestro <ruta>`, obligatoria en las pruebas; (2) `publicar --simulacro`, que informa qué insertaría sin escribir; (3) guardar un hash del maestro en la corrida y abortar si el archivo cambió entre la detección y la publicación; (4) escribir el resultado en un archivo **nuevo** (`maestro_actualizado_<fecha>.xlsx`) que una persona sube a SharePoint, en vez de editar la copia local en sitio.

**10. La métrica de éxito no se puede calcular.**
Ninguna de las 17 columnas de Movilidad ni de las 20 de Circulación es fecha de alta o autor: no existe el dato con el que construir la línea base, ni se puede reconstruir hacia atrás. Y medir importa: de las 225 filas, **175 tienen fecha límite ya vencida y solo 14 están vigentes** (36 sin fecha usable), así que la base se mantiene a ráfagas y «una semana sin resultados» no distingue un scraper roto de la temporada baja.
*Arreglo:* antes de F3, añadir `fecha_registro` y `origen` (`manual` | `scraper`) a las dos hojas y rellenar `origen=manual` en las 225 existentes. Mientras tanto, fijar la línea base a mano: contar cuántas convocatorias añadió el equipo en los últimos 3 meses y dejar ese número escrito aquí.

**11. El botón (F7) no es desplegable todavía, y el plan debe decirlo sin matices.**
`server/Program.cs` hace `builder.WebHost.UseUrls($"http://localhost:{port}")`: enlaza **solo a loopback**, así que «funciona en intranet» es falso sin cambiar eso. No hay una sola línea de autenticación o autorización. Y el endpoint propuesto lanza un proceso del sistema: es superficie de ejecución de comandos, cuando DI-GSI-010 exige Ethical Hacking antes de producción y SSO vía LDAP.
*Arreglo:* el disparador de esta entrega es Task Scheduler, punto. Si se quiere el botón en local: solo con el gate `import.meta.env.DEV`, la API en loopback a propósito, el endpoint **sin aceptar parámetros del cliente** (ni fuentes, ni rutas, ni límites) y un único trabajo concurrente. Habilitarlo en producción solo tras LDAP y Ethical Hacking, como condición escrita.
