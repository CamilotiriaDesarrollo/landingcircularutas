# Plan — Auto-scraper de convocatorias internacionales

Documento de diseño para automatizar la detección de nuevas convocatorias de la **Ventana Internacional**, con aprobación humana previa a la publicación.

Estado: **propuesta, sin implementar**. Fecha: 21 de octubre de 2026.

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
client/src/pages/InternacionalizacionPage.tsx  → mapa Leaflet + filtros + acordeón
        │
        ▼  tsc && vite build → client/dist → Vercel (Root Directory = client, 100% estático)
```

La aprobación hoy ya existe, pero vive en el Excel: columna `Se verificó` / `SE VERIFICÓ` (`Si`/`No`) y comentarios con hilo donde el equipo se asigna tareas de revisión.

### El problema

1. **Buscar convocatorias nuevas es trabajo manual.** Las 225 filas apuntan a **197 dominios distintos**, y **181 de ellos aparecen una sola vez**. No hay un puñado de portales que concentre el volumen: alguien está entrando a sitio por sitio.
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
│   └── vigilancia.yaml                  ← Nivel B: generado desde el Excel (197 dominios)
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

El dato que define la arquitectura: **181 de los 197 dominios aparecen una sola vez**. Escribir un adaptador por sitio es imposible de mantener. Por eso el scraper trabaja en dos niveles con objetivos distintos:

**Nivel A — Descubrimiento (agregadores).** Un puñado de portales que publican convocatorias nuevas de forma continua y estructurada. Cada uno con su adaptador declarado en YAML. Es de donde salen las convocatorias que el equipo **todavía no conoce**. (Lista validada en §8.)

**Nivel B — Vigilancia (cola larga).** Los 197 dominios ya registrados en el Excel, en su mayoría organizaciones con una convocatoria anual recurrente. Aquí no se descubre: se **detecta la nueva edición**. Cascada genérica, en este orden, parando en el primer éxito:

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

`scraper/salidas/<fecha>/Convocatorias_nuevas_<fecha>.xlsx`, una hoja por hoja destino, con **las mismas columnas del maestro en el mismo orden** (para que aprobar sea copiar y pegar, o que el publicador las inserte solo) más estas columnas de control al final:

| Columna | Contenido |
|---|---|
| `estado_revision` | `pendiente` / `aprobada` / `rechazada` — con validación de lista desplegable |
| `hoja_destino` | `Movilidad Internacional` / `CirculaciónInt.` |
| `fuente` | nombre de la fuente del registro de YAML |
| `fuente_url` | URL exacta de donde salió |
| `fecha_deteccion` | fecha de la corrida |
| `confianza` | `alta` (JSON-LD o WP REST con fecha parseada) / `media` (selectores) / `baja` (fecha sin parsear o campos faltantes) |
| `campos_faltantes` | lista de campos que el revisor debe completar a mano |
| `hash` | identificador de la fila, para que el publicador la reconozca |
| `nota_scraper` | por qué se propuso (palabra clave que disparó, fecha detectada) |

Junto al Excel: `reporte.md` legible y `reporte.json` para máquina, con fuente por fuente: consultadas, items encontrados, nuevas, descartadas por duplicado, descartadas por criterio, y errores con su causa.

### Aprobación

La persona abre el Excel y pone `aprobada` o `rechazada` en cada fila. Es el mismo gesto que ya hacen con `SE VERIFICÓ`. Puede además corregir cualquier celda: el publicador respeta lo que quedó escrito en el Excel, no lo que el scraper había detectado.

### Publicación — `python -m conecta_scraper publicar`

1. **Respalda el maestro** a `Ventana internacional/respaldos/maestro_<fecha-hora>.xlsx`. Siempre, antes de cualquier escritura.
2. Lee solo las filas `aprobada`. `pendiente` y `rechazada` se ignoran (y quedan registradas en `estado.json` para no volver a proponerlas).
3. Inserta las filas en la hoja destino del maestro, **sin tocar** fórmulas, validaciones, tablas ni comentarios: escribe por debajo del último registro y extiende el `ref` de la tabla.
4. Geocodifica lo nuevo y regenera el dataset del front.
5. Deja el resultado en el working tree, **sin commitear**: el commit y el despliegue los decide una persona.

### Dataset del front: pasar de `.ts` a JSON

Hoy el dataset es un array literal dentro de `client/src/data/eventosInternacionales.ts`. Recomendación: generar `client/public/data/eventosInternacionales.json` y que la página lo lea con `fetch`, exactamente como ya hace el mapa (`client/src/pages/MapaCirculacion.tsx:2487`, con guard `if (!r.ok) throw new Error(...)` y `.catch(() => setErrorDatos(true))`). Ventajas: publicar deja de requerir `tsc`, y el archivo es inspeccionable. La interfaz `EventoInternacional` se queda donde está, como tipo del `fetch`.

Alternativa de cero cambios en la página: regenerar el `.ts`. Funciona, pero mantiene el acople entre publicar datos y compilar código.

Tres cosas de la página que el publicador tiene que respetar o va a romper algo (son reales, están en el código hoy):

- `COUNTRY_CENTERS` (`eventosInternacionales.ts:1560`) cubre **21 países**. Un país nuevo sin entrada cae al encuadre mundial. El publicador debe añadir la entrada al geocodificar.
- `REGION_COLORS` (`:1550`) tiene 7 regiones y el acceso usa `?? '#7C3AED'`: una región fuera de catálogo se pinta violeta **en silencio**. El publicador debe fallar ruidosamente si la región no está en el catálogo.
- `InternacionalizacionPage.tsx:201` filtra el enlace con `ev.web?.startsWith('http')`. Una URL sucia (o un blob con email) **no renderiza el enlace**. De ahí que `normalizar/enlaces.py` sea obligatorio, no cosmético.

---

## 8. Registro de fuentes — Nivel A

> Pendiente de completar con los resultados de la validación en curso (se comprueba de cada candidata: URL exacta del listado, tipo de acceso real, `robots.txt`, paginación y volumen).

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
| **F0** | `scraper/` con `requirements.txt` y configuración. `pip install dateparser feedparser rapidfuzz tldextract trafilatura` (el resto ya está instalado). | `python -m conecta_scraper diagnostico` lista versiones y confirma Chromium. |
| **F1** | `maestro.py` + `dedup.py`: lee el Excel, normaliza las 225 filas, construye las claves. | Imprime 158 + 67 registros y 0 duplicados internos inesperados; el conteo de claves cuadra con el de filas. |
| **F2** | `fuentes-init`: genera `vigilancia.yaml` desde los 197 dominios del Excel, con el tipo de acceso detectado por sondeo. | El YAML clasifica cada dominio y marca los `no_vigilable` con motivo. |
| **F3** | Cascada de extracción + Nivel A completo. | Corrida en seco contra 3 fuentes conocidas: encuentra convocatorias que ya están en el maestro (prueba de que extrae bien) y las descarta por duplicado (prueba de que deduplica bien). |
| **F4** | Excel de cola + reportes. | Se abre en Excel sin advertencias, los desplegables de `estado_revision` funcionan, el reporte cuadra con las filas. |
| **F5** | `publicar` + regeneración del dataset del front. | Con 2 filas marcadas `aprobada`: respalda el maestro, inserta solo esas 2, regenera el JSON, la página las muestra en el mapa con sus coordenadas. |
| **F6** | `correr_scraper.ps1` + tarea semanal. | Ejecución manual de la tarea desde Task Scheduler produce una carpeta de corrida completa. |
| **F7** | `ConvocatoriasController` en la API .NET + botón (solo en dev). | Clic en el botón → `202` → la corrida aparece y el Excel queda disponible. |

F1–F5 son la línea crítica: con eso el ciclo detectar → aprobar → publicar ya funciona a mano. F6 lo automatiza y F7 es comodidad.

---

## 12. Riesgos

> Pendiente de completar con el resultado de la revisión adversarial en curso.
