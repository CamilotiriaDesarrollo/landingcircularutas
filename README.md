# Plataforma de Circulación y Rutas — Ministerio de las Culturas

Portal de entrada (landing) a los sistemas de información del **Ministerio de las Culturas, las Artes y los Saberes** de Colombia. El usuario llega, se orienta y navega hacia los diferentes sistemas institucionales mediante tarjetas y enlaces, con secciones dedicadas a la circulación de la oferta cultural en el territorio y a la ventana internacional.

> Es una interfaz de aterrizaje, construida de forma incremental. El diseño y los sistemas enlazados se irán añadiendo por fases.

---

## Tabla de contenido

- [Características](#características)
- [Stack tecnológico](#stack-tecnológico)
- [Requisitos previos](#requisitos-previos)
- [Puesta en marcha](#puesta-en-marcha)
- [Scripts disponibles](#scripts-disponibles)
- [Variables de entorno](#variables-de-entorno)
- [Estructura del proyecto](#estructura-del-proyecto)
- [Arquitectura del frontend](#arquitectura-del-frontend)
- [API del backend](#api-del-backend)
- [Despliegue](#despliegue)
- [Calidad de código](#calidad-de-código)
- [Convenciones](#convenciones)
- [Documentación adicional](#documentación-adicional)

---

## Características

- **TirillaF** — barra institucional de logos con efecto *dock magnético* (escalado por proximidad del cursor, estilo macOS) y *carrusel infinito* animado por `requestAnimationFrame`, sin librerías de animación externas. Variantes clara/oscura y responsive de 320 px a 4K.
- **Landing principal** (`HomeLanding`) — hero institucional, accesos a los sistemas y secciones de contenido.
- **Mapa de circulación** (`MapaCirculacion`) — mapa interactivo de Colombia con **Leaflet** (API imperativa) y capas GeoJSON por departamento; 88 circuitos repartidos en 6 familias (Libro, Sonoro, Patrimonio, Escénico, Nodos Mercados, Nodos BICN), cada una con su color y su pestaña de "tipo de circuito".
- **Ecosistema de circulación** — carrusel paginado de iniciativas/nodos culturales.
- **Ventana internacional** (`InternacionalizacionPage`) — sección de eventos internacionales **cargada bajo demanda** (bloque `@defer`) para aligerar el bundle inicial. Los datos salen de `client/public/data/eventosInternacionales.json`, que genera el scraper tras la aprobación humana; el array embebido en `src/app/data/` queda como respaldo si el JSON no está.
- **Auto-scraper de convocatorias** (`scraper/`) — detecta convocatorias internacionales nuevas una vez por semana y las deja en un Excel de cola. **Nada se publica sin que una persona lo apruebe.** Extracción determinista, sin IA en tiempo de ejecución. Ver [el plan](docs/PLAN-AUTOSCRAPER-CONVOCATORIAS.md) y [el README del scraper](scraper/README.md).
- **Versión para celular**: en pantallas de 767 px o menos los mapas y la red se reemplazan por listas, fichas y paneles inferiores. El escritorio no cambia. Ver [las notas técnicas](docs/NOTAS-TECNICAS-VERSION-CELULAR.md).
- **Accesibilidad** — barra de accesibilidad flotante y semántica orientada a grado AA (NTC 5854).

---

## Stack tecnológico

| Capa | Tecnología |
|------|------------|
| Lenguaje | TypeScript 6 |
| UI | Angular 22 (standalone + signals, zoneless) |
| Build / dev server | Angular CLI (`@angular/build`) |
| Mapas | Leaflet 1.9 (API imperativa, sin wrapper) |
| Estilos | CSS puro modularizado por sección (sin frameworks de UI) |
| Backend | ASP.NET Core 10 (LTS) + C# |
| Auto-scraper | Python 3.12 · requests + BeautifulSoup + feedparser · Playwright solo donde hace falta JS · openpyxl |
| Seguridad backend | Cabeceras de seguridad propias + CORS |
| Despliegue | Vercel (frontend) · IIS / Azure App Service (backend) |

Sin librerías de UI externas (sin Tailwind, Bootstrap ni Material UI): el sistema de diseño es propio.

---

## Requisitos previos

- **Node.js 24, desde la versión 24.15**, para el frontend, con el npm que trae incluido. Es lo que exige Angular 22. También sirven la 22, desde la 22.22.3, y la 26 en adelante.
- **.NET SDK 10 (LTS)** — para el backend. `winget install Microsoft.DotNet.SDK.10`
- Git.

El frontend funciona de forma autónoma para ver la interfaz. El backend solo es necesario para consumir la API de sistemas.

---

## Puesta en marcha

```bash
# 1. Clonar el repositorio
git clone https://github.com/CamilotiriaDesarrollo/landingcircularutas.git
cd landingcircularutas
```

### Frontend (puerto 4200)

```bash
cd client
npm ci
npm start
```

Abrir en el navegador: <http://localhost:4200>

Para generar la versión de producción:

```bash
cd client
npm ci
npm run build
```

El resultado queda en `client/dist/client/browser`.

### Backend (puerto 3000) — opcional

```bash
cd server
dotnet run
```

El cliente proxea automáticamente las llamadas a `/api` hacia `http://localhost:3000` (configurado en `client/proxy.conf.json`), por lo que no hay que tocar URLs en el frontend. Si el puerto 3000 está ocupado, levanta el backend en otro (variable de entorno `PORT`, o `appsettings.Development.json`) y cambia el `target` de ese mismo archivo.

---

## Scripts disponibles

Cliente (`client/`, npm):

| Script | Qué hace |
|--------|----------|
| `npm start` | Dev server de Angular en :4200, con proxy `/api` → :3000 |
| `npm run build` | `ng build` → `client/dist/client/browser/` |
| `npm run watch` | Build incremental en modo desarrollo |
| `npm run logos` | Regenera `data/logos-inline.ts` desde `public/logos/*.svg` |
| `npx prettier --write "src/**/*.{ts,html,css}"` | Formatea |

Servidor (`server/`, .NET CLI):

| Comando | Qué hace |
|---------|----------|
| `dotnet run` | Levanta la API con recarga de configuración |
| `dotnet watch` | Levanta la API recompilando al guardar |
| `dotnet build` | Compila a `server/bin/` |
| `dotnet publish -c Release -o publish` | Genera el artefacto de despliegue |
| `dotnet format` | Formatea el código C# |

---

## Variables de entorno

Backend — se leen de variables de entorno o de `appsettings.{Environment}.json` (las variables de entorno tienen prioridad):

| Variable | Por defecto | Descripción |
|----------|-------------|-------------|
| `PORT` | `3000` | Puerto en el que escucha Kestrel |
| `CLIENT_URL` | `http://localhost:5173` | Origen permitido por CORS |
| `ASPNETCORE_ENVIRONMENT` | `Development` | Entorno de ejecución |

En producción, los valores sensibles van por variables de entorno del servidor (IIS / App Service), **nunca** commiteados en `appsettings.json`.

---

## Estructura del proyecto

```
landingcircularutas/
├── client/                          # Frontend (Angular 22, standalone + signals)
│   ├── angular.json                 # Estilos globales (leaflet.css antes que los propios), presupuestos
│   ├── proxy.conf.json              # Proxy /api → :3000 del dev server
│   ├── vercel.json                  # framework angular, salida dist/client/browser, rewrite SPA
│   ├── tsconfig.json                # strict + alias @/* → src/app/*
│   ├── scripts/generar-logos-inline.mjs  # Sustituye al `?raw` de Vite (npm run logos)
│   ├── public/                      # Servido en la raíz
│   │   ├── data/                    # Datos: circuitos, rutas y municipios (GeoJSON), agenda, festivales y convocatorias
│   │   ├── images/ · logos/         # bailarines.jpg, banners, SVG de los sistemas
│   └── src/
│       ├── styles.css               # Orquesta los parciales de styles/ vía @import
│       ├── styles/                  # CSS global modularizado (base, tirillaF, footer,
│       │                            #   homeLanding, mapaCirculacion, internacionalizacion).
│       │                            #   Global a propósito: las clases son BEM compartidas y
│       │                            #   el encapsulamiento de Angular las rompería.
│       └── app/
│           ├── app.ts / app.html    # Shell: conmuta landing ↔ ventana internacional
│           ├── components/
│           │   ├── tirilla-f/               # Dock magnético + carrusel infinito (rAF)
│           │   ├── header-mincultura/ · footer-mincultura/
│           │   ├── accesibilidad-bar/
│           │   ├── ecosistema/              # Carrusel paginado del ecosistema
│           │   ├── banco-conocimiento/      # Sitios de referencia de la Ventana internacional
│           │   ├── hoja-inferior/           # Panel inferior de la versión para celular
│           │   └── boton-buscar-convocatorias/  # Dispara el scraper (en prod, solo el equipo)
│           ├── data/                # Datasets locales
│           │   ├── sistemasDemo.ts · logos-inline.ts (generado)
│           │   ├── eventosInternacionales.ts · iniciativas.ts · nodosCulturales.ts
│           │   ├── redesSociales.ts
│           │   └── circuitosPropuestos.ts   # 88 circuitos en 6 familias
│           ├── pages/
│           │   ├── home-landing/            # Vista principal
│           │   ├── internacionalizacion/    # Ventana internacional (@defer)
│           │   ├── circulacion-movil/ · ventana-movil/  # Vistas de la versión para celular
│           │   └── mapa-circulacion/
│           │       ├── mapa-circulacion.ts/.html  # Paneles, ficha y orquestación
│           │       ├── mapa-circulacion.logica.ts # Geometría pura portada verbatim
│           │       ├── capa-circuito.ts           # Polígonos, nodos, banderines, ruta
│           │       ├── capas-mapa.ts              # Región, puntos, rutas, control de paneo
│           │       └── ficha-desplegable/ · tipo-tabs/ · grafo-circuitos/ · agenda-festivales/
│           ├── services/            # Pantalla, navegación, accesibilidad y estilos de Leaflet
│           └── types/index.ts       # Tipos de dominio (Sistema, Usuario)
│
├── server/                          # Backend (ASP.NET Core 10 + C#)
│   ├── Circulaturas.sln
│   ├── Circulaturas.Api.csproj
│   ├── Program.cs                   # Composición: CORS, cabeceras, controladores — puerto 3000
│   ├── appsettings.json · appsettings.Development.json
│   ├── Controllers/
│   │   ├── SistemasController.cs    # GET /api/sistemas
│   │   └── HealthController.cs      # GET /api/health
│   ├── Services/SistemasService.cs  # Carga sistemas.json una vez al arrancar
│   ├── Models/Sistema.cs
│   ├── Middleware/SecurityHeadersMiddleware.cs
│   └── Data/sistemas.json           # Lista de sistemas servida por la API
│
├── scraper/                         # Auto-scraper de convocatorias (Python 3.12)
│   ├── fuentes/agregadores.yaml     # Nivel A: portales que publican convocatorias nuevas
│   ├── fuentes/vigilancia.yaml      # Nivel B: los 190 dominios que ya están en el maestro
│   ├── decisiones.jsonl             # Versionado: qué se aprobó y rechazó, y quién
│   └── src/conecta_scraper/         # CLI: diagnostico · fuentes-init · scrape · publicar
│
├── scripts/
│   └── correr_scraper.ps1           # Lo que invoca la tarea semanal de Windows
│
├── docs/
│   ├── CONTEXTO-INSTITUCIONAL.md     # Infraestructura y lineamientos del Ministerio
│   └── PLAN-AUTOSCRAPER-CONVOCATORIAS.md  # Diseño, fuentes validadas y riesgos del scraper
│
├── .editorconfig · .prettierrc.json · .gitattributes
└── README.md
```

---

## Arquitectura del frontend

- **Composición de la vista.** `app.ts` compone barra de accesibilidad, header, `HomeLanding`, `TirillaF` y footer, y conmuta entre la vista *landing* y la *ventana internacional* con una señal local — sin router, para que el botón «atrás» del navegador siga comportándose igual que antes. La ventana internacional va en un bloque `@defer`, que la saca del bundle inicial junto con su dataset.
- **Alias de imports.** `@` apunta a `client/src/app` (en `tsconfig.json`), p. ej. `import { TirillaF } from '@/components/tirilla-f/tirilla-f'`.
- **Logos SVG inline.** Los logos se importan como texto crudo (`?raw`) y se inyectan en el DOM, heredando color vía `currentColor`. Ver `data/sistemasDemo.ts`.
- **Estilos.** `styles.css` solo orquesta, vía `@import`, los parciales de `src/styles/` divididos por sección; el CSS compilado es equivalente al monolito previo.
- **Code-splitting.** El `@defer` de la ventana internacional la deja en un chunk aparte (~203 kB) que no se descarga hasta abrirla.
- **Circuitos del mapa.** `data/circuitosPropuestos.ts` define cada circuito (recorrido, nodo principal y sus municipios) — 88 circuitos en 6 familias: Circuito Libro (40), Circuito Sonoro (13), Circuito Patrimonio (9), Circuito Escénico (9), Nodos Mercados populares (7) y Nodos BICN (10). Cada familia es una entrada de `CIRCUITO_CONFIG` en `mapa-circulacion.logica.ts` (color, etiqueta de la pestaña «tipo de circuito»); sumar una familia nueva no pide más cambio de código que esa entrada, siempre que sus circuitos sigan el mismo modelo Región → Subregión → Circuito → Nodo → Recorrido. Cada municipio se ancla a **un** espacio cultural real de `public/data/circuitos.geojson` mediante `espacioId` (biblioteca, casa de la cultura, teatro...), y de ese mismo espacio salen el marcador, la parada de la ruta, la tarjeta y la lista «Puntos del circuito»: primero se busca un espacio del tipo propio de la familia en ese municipio; si no hay, el mejor espacio real de cualquier tipo que exista en ese mismo municipio; nunca se usa un espacio de otro municipio. Para los municipios sin ningún espacio cultural en el dataset (8 casos: Barranquilla, Bucaramanga, Medellín, Plato, Chiquinquirá, Orocué, Cravo Norte, Fonseca), el ancla es un punto sintético en el centroide real de su polígono municipal del DANE, con `circuito: 'Centroide municipal'` y una `fuente` que lo deja explícito — nunca se inventa un edificio. Las rutas (`rutas_lineas.geojson`) usan geometría de carretera calculada con OSRM sobre OpenStreetMap, enlazadas por el texto del recorrido (donde no hay vía real, la geometría es una línea recta entre paradas, sin distancia/tiempo inventados — `geometria_fuente: 'recta (sin ruta vial)'`); los polígonos de municipio (`municipios_circuitos.geojson`, 171 en total) son del DANE (MGN 2021). Un circuito puede tener de 1 a 4 paradas (los de un solo nodo, como Vaupés o Medellín-Escénico, no tienen ruta que dibujar). En desarrollo, `verificarAnclas()` avisa por consola si algún `espacioId` dejó de coincidir con su espacio (p. ej. al regenerar `circuitos.geojson`).
- **Selección de región y de tipo.** En «Circuitos propuestos» cada región se elige tocando su cabecera: el mapa se acerca a ella, marca sus departamentos y muestra **solo** las rutas de sus circuitos, cada una con el nombre del circuito (al tocar una ruta o su nombre se abre ese circuito); sin región elegida se ve el mapa completo. Las pestañas «Tipo de circuito» (una por familia de `CIRCUITO_CONFIG`) filtran además por familia. Para sumar una región nueva, además de sus circuitos en `circuitosPropuestos.ts`, agrega sus departamentos (`DEPARTAMENTOS_REGION`, códigos DANE de 2 dígitos) y, si quieres un encuadre propio, `LIMITES_REGION` (si no, el mapa se ajusta solo a los municipios de sus circuitos). Una misma región de la app puede listar más de un departamento ya usado por otra región (p. ej. Casanare aparece en Orinoquia y en Llanos) cuando el Word clasifica esa misma geografía en familias de circuito distintas — es intencional, está comentado en el código donde ocurre.

---

## API del backend

API ASP.NET Core en `http://localhost:3000`. Cabeceras de seguridad en toda respuesta (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Content-Security-Policy`, políticas cross-origin) y CORS restringido a `CLIENT_URL`. HSTS se emite solo fuera de desarrollo, donde sí hay HTTPS.

| Método | Ruta | Descripción | Respuesta |
|--------|------|-------------|-----------|
| `GET` | `/api/health` | Healthcheck | `{ "status": "ok", "timestamp": "<ISO>" }` |
| `GET` | `/api/sistemas` | Lista de sistemas institucionales | Array de `Sistema` desde `Data/sistemas.json` |
| `POST` | `/api/internacional/scrape` | Dispara una corrida del scraper de convocatorias | `202` con el id de la corrida, o `409` si ya hay una |
| `GET` | `/api/internacional/corridas/{id}` | Estado y últimas líneas de esa corrida | `{ id, estado, mensaje, salida[] }` |

El JSON sale en camelCase (convención web de `System.Text.Json`), igual que lo devolvía el backend anterior, así que el cliente no necesitó cambios.

Los endpoints de `/api/internacional` de la API .NET **no son desplegables tal como están**: la API escucha solo en loopback (`Program.cs`) y no tiene autenticación, y el endpoint lanza un proceso del sistema. Por eso no aceptan ningún parámetro del cliente y admiten un único trabajo concurrente. En producción esas mismas rutas las atienden las funciones de Vercel de `client/api/internacional/`, que corren el scraper en GitHub Actions y piden la clave del equipo (ver *Corrida del scraper en producción*, más abajo).

Tipo `Sistema` (`client/src/app/types/index.ts`):

```ts
interface Sistema {
  id: string
  nombre: string
  descripcion: string
  url: string
  icono?: string
  categoria: string
  activo: boolean
}
```

---

## Despliegue

El frontend se despliega en **Vercel**, importando el repositorio con **Root Directory = `client`** (en "Import Project" → "Import single project" sobre la carpeta `client`, no sobre la raíz del monorepo ni el preset "Services").

La configuración vive en `client/vercel.json`, no en la raíz: `framework: angular`, `outputDirectory: dist/client/browser` y un *rewrite* de `/(.*)` a `/index.html` para que la SPA responda en cualquier ruta. Dos cosas que importan:

- **La salida de Angular no es `dist/`**, sino `dist/<nombre del proyecto>/browser`. El proyecto se llama `client` (en `angular.json` y `package.json`), de ahí `dist/client/browser`. Si se renombra el proyecto, hay que cambiar también el `outputDirectory`.
- **El `vercel.json` no puede estar en la raíz del repo.** Con Root Directory ya puesto en `client`, un archivo en la raíz con rutas tipo `cd client && ...` hace que Vercel intente entrar a `client/client` y el build falla (ya pasó una vez, ver `f0d0859`).

### Corrida del scraper en producción

En Vercel no hay servidor propio donde lanzar una hora de Python con Chromium, así que el botón «Buscar convocatorias» funciona así en producción:

```
página (?equipo + clave)  →  client/api/internacional/*.mjs (Vercel)  →  GitHub Actions
                                                                         .github/workflows/corrida-scraper.yml
página ⭳ Excel  ←  función lee la rama `corridas`  ←  el workflow deja ahí el Excel y el reporte
```

- **Quién lo ve.** El ciudadano no: el botón aparece solo al abrir la página con `?equipo` (https://landingcircularutas.vercel.app/?equipo → «Explorar Ventana Internacional») y escribir la clave del equipo. El navegador la recuerda; «Salir» la borra.
- **Mismo contrato que la API .NET**, así que el componente no distingue con cuál habla: `POST /scrape`, `GET /corridas/{id}`, `GET /ultima`, `GET /ultima/excel`, `GET /corridas/{id}/excel`.
- **Corrida semanal.** El mismo workflow corre solo cada lunes a las 06:00 de Bogotá (`schedule`), sin que nadie apriete el botón.
- **Revisión en la página («✓ Revisar (N)»).** Junto al botón, con la misma clave: la lista de lo que falta decidir de todas las corridas, primero lo que cierra antes. Se marca Aprobar o Rechazar, se corrige región y país si hace falta, se escribe quién revisa y se publica. `POST /revision` dispara `.github/workflows/publicar-revision.yml`, que corre el `publicar` de siempre y sube a `main` el maestro, el dataset y `decisiones.jsonl`; Vercel despliega y lo aprobado aparece en unos minutos. `GET /pendientes` y `GET /revision/{id}` alimentan la lista y el progreso. Solo existe en producción: la API .NET no tiene esas rutas.
- **Variables de entorno en Vercel** (Project → Settings → Environment Variables, entorno *Production*), y luego *Redeploy*:
  - `CLAVE_EQUIPO`: la clave que escribe el equipo en la página. Larga y aleatoria.
  - `GITHUB_TOKEN_CORRIDAS`: token de grano fino de GitHub (Settings → Developer settings → Fine-grained tokens) limitado a este repositorio, con **Actions: Read and write** y **Contents: Read-only**. Tiene fecha de vencimiento: al vencer, la página lo dice y hay que crear otro.
- **Qué deja cada corrida.** En la rama `corridas`: `ultima.json`, `indice.json`, `salidas/<corrida>/` (Excel de cola y reporte) y la caché `estado/estado.json`. En `main`: un commit con `scraper/decisiones.jsonl`, la memoria de lo ya propuesto; `.gitattributes` lo une con `merge=union`, así que un `git pull` no choca aunque el portátil también haya añadido líneas. Los snapshots HTML quedan 30 días como artefacto de la corrida.
- **Límites que siguen en pie.** Es una clave compartida, no LDAP/SSO: no registra qué persona pidió la corrida (en `decisiones.jsonl` sale como `nube-web-<código>`, uno por corrida). Conviene sumar en Vercel una regla de *rate limit* del firewall para `/api/internacional/*`. DI-GSI-010 pide SSO y Ethical Hacking antes de producción; esto es un puente hasta que exista.

**El backend .NET no corre en Vercel** (sus runtimes son Node, Python, Go y Ruby). Va en IIS con el ASP.NET Core Hosting Bundle, o en Azure App Service:

```bash
cd server
dotnet publish -c Release -o publish
```

El contenido de `server/publish/` es lo que se copia al servidor. En IIS hay que tener instalado el **ASP.NET Core Hosting Bundle 10** en la máquina destino.

Para infraestructura propia del Ministerio (IIS / Nginx / Apache), basta servir el contenido estático de `client/dist/client/browser` tras `npm run build`. Todo intercambio debe ir sobre SSL/TLS. Tres cosas que importan:

- **Va en la raíz de un dominio o subdominio.** Las rutas de los archivos empiezan en `/`, y en una subcarpeta la página queda en blanco.
- **El servidor debe reconocer `.geojson` (`application/geo+json`) y `.webp` (`image/webp`).** IIS no entrega los tipos que no tiene registrados: sin `.geojson`, el mapa sale sin espacios ni rutas.
- **El backend no se publica todavía.** Primero necesita el ingreso con Directorio Activo y un límite de solicitudes.

---

## Calidad de código

- El cliente usa el chequeo estricto de plantillas de `ng build`.
- **Prettier** + **EditorConfig** + `.gitattributes` (finales de línea LF) para estilo consistente.
- Antes de subir cambios: en `client/`, `npm run build` debe terminar sin errores ni avisos; en `server/`, `dotnet build` (sin advertencias, el proyecto las trata como errores) y `dotnet format --verify-no-changes`.

---

## Convenciones

- Español para nombres de dominio/negocio, inglés para código técnico.
- Componentes en `PascalCase`; archivos en `camelCase`.
- Sin comentarios obvios; comentar solo el *porqué* no evidente.
- Sin librerías de UI externas hasta consolidar el sistema de diseño institucional.
- Documentación en español.

---

## Documentación adicional

- [Historial de cambios de Circulaturas — octubre de 2026](docs/HISTORIAL-CAMBIOS-CIRCULATURAS-2026-10.md) — resumen de identidad, mapa, constelación, agenda, Ventana Internacional y datos
- [Notas técnicas de la versión para celular](docs/NOTAS-TECNICAS-VERSION-CELULAR.md): componentes creados y modificados, mediciones y límites conocidos
- [Contexto institucional y lineamientos del Ministerio](docs/CONTEXTO-INSTITUCIONAL.md)
- [Plan del auto-scraper de convocatorias](docs/PLAN-AUTOSCRAPER-CONVOCATORIAS.md) — diseño, las fuentes Nivel A validadas con peticiones reales, y los riesgos con su arreglo
- [README del scraper](scraper/README.md) — comandos, el ciclo detectar → aprobar → publicar, y lo que el scraper nunca hace
- `CIRCUITOS OCT. 8.docx` (raíz del repo) — el documento fuente de los circuitos, con comentarios de Word anotando qué se construyó en el mapa por sección, los casos límite verificados (nombres oficiales, departamentos, tramos sin vía) y por qué algunas secciones (Circuito Museológico, Nodos arqueológicos, Festivales) no se convirtieron en circuitos del mapa.
