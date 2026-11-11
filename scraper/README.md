# Scraper de convocatorias — Ventana Internacional

Detecta convocatorias nuevas y las deja en una cola para que **una persona las
apruebe**. Nada llega a la web sin esa aprobación.

Diseño completo: [`docs/PLAN-AUTOSCRAPER-CONVOCATORIAS.md`](../docs/PLAN-AUTOSCRAPER-CONVOCATORIAS.md).

## Estado

| Fase | Qué entrega | Estado |
|---|---|---|
| F0 | Paquete, dependencias, configuración | ✅ |
| F1 | Lectura del Excel maestro + normalización de enlaces, fechas y vocabulario | ✅ 225 registros (158 + 67) |
| F2 | `vigilancia.yaml` generado desde los dominios del maestro | ✅ 190 dominios |
| F2.1 | Encoding del CLI, sondeo que no acepta fuentes mudas, `url_listado` como unidad de vigilancia | ✅ |
| F3 | Cascada de extracción (feed → WP REST/API → JSON-LD → HTML → Playwright) + Nivel A | ✅ |
| F4 | Excel de cola + `reporte.md` / `reporte.json` | ✅ |
| F5 | `publicar`: aprobadas → maestro → dataset de los dos frontales | ✅ |
| F6 | Corrida semanal | ✅ lunes 06:00 (America/Bogota), en GitHub Actions desde nov. 2026 |
| F7 | Botón en la Ventana Internacional (local con la API .NET; en producción con GitHub Actions) | ✅ |
| F8 | Revisión desde la página: aprobar o rechazar sin Python, y la nube publica | ✅ |

## Uso

Desde `scraper/` (el paquete vive en `src/`, así que hace falta el `PYTHONPATH`):

```bash
# Windows PowerShell
$env:PYTHONPATH = 'src'; $env:PYTHONIOENCODING = 'utf-8'

# Entorno, maestro, fuentes y memoria de decisiones
python -m conecta_scraper diagnostico

# Corrida completa: detecta y deja el Excel de cola
python -m conecta_scraper scrape

# Solo descubrimiento, o solo una fuente, sin tocar estado ni decisiones
python -m conecta_scraper scrape --nivel A --solo res-artis --en-seco

# Genera fuentes/vigilancia.yaml desde los dominios del Excel
python -m conecta_scraper fuentes-init

# Igual, pero además sondea cada dominio (1 petición/s: los 190 tardan ~45 min)
python -m conecta_scraper fuentes-init --sondear
python -m conecta_scraper fuentes-init --sondear --resondear --limite 12

# Trae el logo y el color de cada sitio del banco de conocimiento (1 petición/s
# por dominio; la primera vez tarda ~20 min). Solo hace falta al añadir sitios
# o cuando un logo cambió.
python -m conecta_scraper identidad
python -m conecta_scraper identidad --solo aerowaves,baboro   # solo esos
python -m conecta_scraper identidad --sin-red                 # rehace sin pedir nada

# Regenera el catálogo del «Banco de conocimiento internacional»
# (client/src/app/data/bancoConocimiento.ts) desde el registro, banco.yaml e
# identidad.json. Hay que correrlo tras tocar cualquiera de los tres.
python -m conecta_scraper fuentes-front

# Publicar lo aprobado. SIEMPRE con --simulacro primero.
python -m conecta_scraper publicar --entrada salidas/<corrida>/Convocatorias_nuevas_*.xlsx --simulacro
python -m conecta_scraper publicar --entrada salidas/<corrida>/Convocatorias_nuevas_*.xlsx
```

En pruebas, `--maestro <copia.xlsx>` es **obligatorio**: nunca se ensaya contra
el Excel del equipo.

## El ciclo completo

```
scrape  ──►  salidas/<corrida>/Convocatorias_nuevas_<corrida>.xlsx
                 │   NUEVAS   la cola: las columnas de las dos hojas del maestro
                 │            + columnas de control (hoja_destino dice a cuál va)
                 │   PASADAS  lo que volvió a salir pero ya se conocía, con su
                 │            corrida y su decisión en decisiones.jsonl
                 │
pendientes ─►  cola/pendientes.json (rama corridas): lo que falta decidir,
                 │   de todas las corridas, sin lo decidido ni lo vencido
                 │
                 ▼  una persona aprueba o rechaza: en la página («Revisar»),
                 │  o en el Excel (estado_revision, revisor, fecha_decision)
                 │
publicar ──►  respalda el maestro  ──►  inserta solo las `aprobada`
                 │                       (+ fecha_registro y origen=scraper)
                 ├──►  client/public/data/eventosInternacionales.json
                 └──►  decisiones.jsonl  (quién aprobó qué y cuándo)
```

Desde la página, `revision-web` convierte lo decidido en un Excel de cola y lo
pasa por este mismo `publicar` en GitHub Actions
(`.github/workflows/publicar-revision.yml`), que sube el resultado a `main`:
Vercel despliega solo. Desde el Excel, `publicar` corre en un portátil y el
commit lo hace una persona.

## Dos niveles de fuente

**Nivel A — Descubrimiento** (`fuentes/agregadores.yaml`, escrito a mano). Los
portales que publican convocatorias nuevas de forma continua: de aquí sale lo
que el equipo todavía no conoce. Cada fuente declara solo **dónde está cada
item y su título**; fecha, país y tipo se derivan del texto con reglas
deterministas, para que haya menos piezas que se rompan cuando el sitio cambie
de plantilla.

**Nivel B — Vigilancia** (`fuentes/vigilancia.yaml`, generado). Los 190
dominios que ya están en el maestro. No descubre: detecta la **nueva edición**.
Sondeados los 190: **68 con RSS, 32 con sitemap, 13 con WordPress REST, 8 con
listado HTML** → 121 extraíbles y 89 con página de listado identificada; 46 no
vigilables (redes, formularios, robots) y 23 sin clasificar (caídos).

El detalle que decide si el Nivel B sirve: la unidad de vigilancia es la
**página de listado**, no la URL registrada en el Excel. De las 218 URLs del
maestro, 105 son enlaces profundos a una convocatoria concreta, y la edición
siguiente se publica en otra URL (de 24 muestreadas, 6 ya dan 404). Vigilar la
URL vieja no encuentra nada nunca. `listado.py` deriva esa página una vez por
dominio y la guarda; si no encuentra ninguna, el dominio queda `no_vigilable`
con su motivo, que es más honesto que vigilar algo que no puede reportar.

## Cómo se alcanza una fuente

Dos preguntas distintas, que conviene no mezclar: **quién trae los bytes**
(transporte) y **cómo se sacan los items de ellos** (extractor). Todo es
determinista; ninguna parte usa IA.

**Extractor**, el primero que aplique:

| Vía | Cuándo | Qué da |
|---|---|---|
| `feed`, `wpjson`, `api` | el sitio publica RSS o WordPress REST | items con título, enlace y fecha |
| `jsonld` | la página trae schema.org (`Event`, `Grant`…) | items con fechas |
| `html` | la fuente declara selectores (`item`, `titulo`) | items; **solo Nivel A los tiene** |
| `sitemap` | no hay selectores pero sí `url_sitemap` | URLs; cada una se descarga |

El sitemap es lo que rescata las fuentes que ningún selector alcanza: da URLs,
no títulos ni fechas, así que `extraccion/sitemap.py` descarga las que
**parecen** convocatoria (por su ruta y su `lastmod`) y las pasa por la misma
derivación de siempre. Tres límites deliberados: 25 páginas por fuente y
corrida, lo ya descargado no se vuelve a pedir (`urls_vistas` en el estado,
con `lastmod` en la clave para que una página actualizada se vea de nuevo) y
la palabra de convocatoria se busca en título, ruta y entradilla, **no** en el
cuerpo entero (medido: en el cuerpo, la precisión era del 15 %).

**Transporte**: `requests`, y Chromium (Playwright) solo cuando la conexión
FALLA —certificado con la cadena incompleta, servidor que no contesta a un
cliente Python—. El navegador pasa por los mismos guardarraíles que
`requests` (robots.txt, 1 petición/s, el mismo User-Agent), y hay dos líneas
que no cruza:

- **Nunca ignora errores de certificado.** Un certificado vencido o con el
  nombre equivocado es un problema del sitio.
- **Nunca se usa tras un rechazo.** Un 403, un 429 o un robots.txt que
  prohíbe son una negativa; probar con otro cliente para insistir sería
  evadirla. Las fuentes bloqueadas por robots.txt siguen bloqueadas.

Cuando el sondeo tiene que recurrir al navegador, lo apunta en el YAML
(`via_navegador: true`) y la corrida va directa a él, sin esperar el minuto
que tarda `requests` en rendirse. Si el sitio arregla su certificado, el
siguiente sondeo lo suelta.

Para reclasificar las fuentes que quedaron sin clasificar (`desconocido`):
`python -m conecta_scraper fuentes-init --sondear`. Tarda: cada host caído
cuesta unos dos minutos hasta que se confirma por los dos caminos.

## Criterio de «convocatoria nueva»

Las **tres** condiciones, o no se reporta:

1. El texto contiene una palabra de convocatoria (`convocatoria`, `open call`,
   `deadline`, `beca`, `residenc`…) **y el título no anuncia resultados**
   (`winners`, `ganadores`, `recipients`, `lauréats`…): una nota de ganadores
   trae «grant» o «scholarship» y a veces fecha futura, pero es el desenlace de
   una convocatoria, no una convocatoria.
2. Se extrajo al menos una fecha **futura** respecto al día de la corrida.
3. La clave `dominio | título sin año | año` no existe ni en el maestro ni en
   `decisiones.jsonl`.

El filtro de resultados es **negativo**, así que se midió antes de escribirlo:
0 falsos positivos sobre las 228 convocatorias que el equipo ya verificó en el
maestro. Es corto a propósito (no incluye `beneficiarios` ni `selección` a
secas, que aparecen en convocatorias reales) y solo mira el título: en el
cuerpo, «winners» aparece en cualquier convocatoria que cuente quién ganó el
año pasado. Quita poco —1 de 88 en la corrida de prueba—: la mayor parte del
ruido son páginas informativas (admisiones, guías), que no se distinguen de una
convocatoria sin falsos positivos, y eso lo resuelve la revisión humana.

Dos ediciones de años distintos **no** son duplicados: son exactamente lo que
el scraper viene a buscar. Por eso la comparación difusa de títulos se hace
dentro del mismo año.

## El banco de conocimiento internacional

La cara pública de las fuentes. En la Ventana Internacional, al final de la
página, cada sitio sale como una tarjeta con su **logo**, su **nombre**, una
frase de **qué se puede consultar allí** y el color de su marca. Está pensado
para quien crea (el «ciudadano artista»), no para quien opera el scraper: **nada
de cómo se lee cada sitio** —acceso, estado, cifras de la corrida— llega a esa
página. Eso vive en el Excel de la corrida y no se repite.

Se genera juntando tres cosas, con una clave común: el **dominio**.

| Archivo | Lo escribe | Contiene |
|---|---|---|
| `fuentes/agregadores.yaml` y `vigilancia.yaml` | el registro | qué sitios hay |
| `fuentes/banco.yaml` | **una persona** | nombre, descripción (≤ 105 caracteres), tipo, disciplinas, país; correcciones y exclusiones |
| `fuentes/identidad.json` | `identidad` | logo, color, idioma, si el sitio abre |

El banco cuenta **sitios**, no fuentes: `aerowaves` (nivel A) y `aerowaves-org`
(nivel B) son el mismo, y las 210 fuentes son 203 dominios.

**Añadir un sitio**

1. `fuentes-init` lo mete en el registro.
2. `identidad --solo <dominio>` trae su logo y su color.
3. Se escribe su ficha en `banco.yaml`. **Sin ficha no sale en la página**; la
   descripción no se deriva de un dominio, y una inventada mandaría a alguien a
   un sitio que no es lo que se le dijo. Se escribe con lo que el sitio dice de
   sí mismo, no de memoria: al comprobar la primera tanda, tres descripciones
   de memoria estaban mal.
4. `fuentes-front` regenera el catálogo y dice qué falta y por qué.

**Quién queda fuera**, y el comando lo cuenta aparte para que «falta su ficha»
siga significando «hay trabajo»: páginas ajenas (un formulario de Typeform, un
perfil de Instagram), sitios que no abren, y los **excluidos a propósito** (la
sección `excluidos` de `banco.yaml`, siempre con su motivo).

**Un dominio vencido que cae en manos de un tercero es el riesgo real de
cualquier lista de enlaces.** `wenow.art`, que era un festival, hoy es un sitio de
apuestas; `fidba.com.ar`, un blog de relleno. `identidad` lo detecta solo —
apuestas, contenido para adultos, hosting suspendido, mantenimiento— y ese
sitio sale del banco sin que nadie tenga que acordarse. Conviene correr
`identidad` de vez en cuando por lo mismo que se corre el scraper: los sitios
cambian.

**Logos**: se copian a `client/public/logos/fuentes/` y se sirven desde el
propio sitio, no se enlazan al original (cargarlos de allí le avisaría a cada
sitio de que alguien abrió esta página). Cuando la máquina elige mal, `banco.yaml`
lo corrige: `logo_url` (otro logo del mismo sitio), `logo_archivo` (uno puesto a
mano), `sin_logo` (la tarjeta usa la inicial). Un logo blanco va sobre un plato
oscuro; el color sale del logo y, si es de una sola tinta, del `theme-color` del
sitio.

## Lo que el scraper nunca hace

- **No modifica el Excel maestro** en la fase de detección. Tiene tablas con
  rangos descuadrados, una validación `#REF!` rota y comentarios con tareas
  asignadas: escribir ahí es pedir una corrupción. `publicar` sí escribe, pero
  respalda antes, siempre, y no toca los `ref` de `Tabla1`/`Tabla2`.
- **No publica sin revisor.** Una fila `aprobada` sin `revisor` y
  `fecha_decision` aborta la publicación (DI-GSI-010 exige saber quién
  autorizó).
- **No duplica.** Correr `publicar` dos veces sobre la misma cola omite lo ya
  insertado, y si el maestro cambió entre la detección y la publicación,
  aborta.
- **No inventa datos.** Si una fecha no se puede parsear, la fila va a la cola
  con `confianza: baja` y los huecos listados en `campos_faltantes`. Si no hay
  coordenadas, se publica sin pin y el reporte lo dice.
- **No ignora `robots.txt`**, va a 1 petición por segundo y por dominio, y se
  identifica con un User-Agent propio del Ministerio. Eso último importa: OEI
  y AECID bloquean por robots a los crawlers de IA pero permiten `*`.
- **No insiste con los logos.** `identidad` pasa por el mismo cliente que el
  resto (robots.txt, un segundo entre peticiones, User-Agent propio): si un
  sitio o su CDN dice que no —robots.txt, 403, 412, 429—, ese sitio sale con su
  inicial y no se busca otra vía. Tampoco usa servicios de terceros (el de
  favicons de Google, por ejemplo): daría la lista de sitios que se consultan.
- **No se fía de un SVG ajeno.** Antes de guardarlo se le quitan scripts,
  manejadores `on*`, `<foreignObject>`, enlaces que no sean internos y todo
  `url()` externo: abierto directamente en una pestaña, un SVG ejecuta su
  JavaScript con el origen de nuestro dominio.
- **No usa IA en tiempo de ejecución.** La extracción es determinista. El
  precio: va a proponer ruido, y por eso la cola de aprobación humana no es
  opcional, es el diseño.
- **No se queda trabado.** Dos corridas no se pisan (`datos/corrida.lock` con
  el PID), y un candado huérfano se libera solo: si el proceso murió, o si el
  candado lleva más de 3 h y su PID pudo ser reutilizado, la corrida siguiente
  lo pisa. Nadie tiene que entrar al servidor a borrar nada, que es el modo de
  fallo que mataría una tarea semanal sin que se note.

## Disparadores

- **Corrida semanal**: lunes 06:00 de Bogotá, en GitHub Actions (el `schedule`
  de `.github/workflows/corrida-scraper.yml`). Hasta noviembre de 2026 era una
  tarea de Windows en un portátil (`scripts/correr_scraper.ps1`); dejó de
  correr cuando el proyecto cambió de carpeta y nadie lo notó. El script sigue
  sirviendo para correr a mano en local.
- **Botón en la página, en local**: llama a `POST /api/internacional/scrape` de
  la API .NET, que lanza el scraper en la misma máquina. Esa API escucha solo en
  loopback y no tiene autenticación: no se despliega.
- **Botón en la página, en producción** (`?equipo` + clave del equipo): las
  funciones de Vercel (`client/api/internacional/`) disparan
  `.github/workflows/corrida-scraper.yml`, que corre este mismo `scrape` en
  GitHub Actions (~15 min). El Excel queda en la rama `corridas` y la página lo
  ofrece desde ahí; las propuestas se suben a `main` en `decisiones.jsonl`.
  Antes de correr el scraper en el portátil conviene un `git pull`, para
  no volver a proponer lo que ya propuso la nube. Configuración: README raíz,
  «Corrida del scraper en producción».
- **«Revisar» en la página, en producción**: lista `cola/pendientes.json` y
  manda lo decidido a `.github/workflows/publicar-revision.yml`. Las corridas
  hechas en un portátil no entran a esa cola solas; se suman con
  `python -m conecta_scraper pendientes --archivo <cola> --cola <Excel>`.

## Qué se versiona y qué no

| Ruta | Git | Por qué |
|---|---|---|
| `decisiones.jsonl` | ✅ versionado | Es la memoria de lo aprobado y lo rechazado, y el registro de quién autorizó qué. Perderlo hace que la corrida siguiente proponga las 225 filas como nuevas. |
| `fuentes/banco.yaml` | ✅ versionado | Lo que se le cuenta al público de cada sitio: lo escribe una persona y nada lo reescribe. |
| `fuentes/identidad.json` y `client/public/logos/fuentes/` | ✅ versionados | Logo y color de cada sitio. Se versionan para que el generador no necesite red y para que el despliegue lleve los logos. |
| `datos/` | ❌ ignorado | Caché desechable: ETag, geocodificación, snapshots HTML, logs, y lo crudo de `identidad` (los logos tal como se descargaron). Se regenera. |
| `salidas/` | ❌ ignorado | Una carpeta por corrida. El Excel aprobado ya quedó en el maestro. |
| rama `corridas` | ✅ rama aparte | Lo que dejan las corridas en la nube: Excel de cola, reporte y caché; la cola de revisión (`cola/`), los Excel publicados desde la página (`revisiones/`) y la caché de coordenadas (`estado/geocache.json`). Aparte para no llenar `main` de binarios; conserva las últimas 60 corridas. |
