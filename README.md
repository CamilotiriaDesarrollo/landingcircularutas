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
- **Mapa de circulación** (`MapaCirculacion`) — mapa interactivo de Colombia con **Leaflet / react-leaflet** y capas GeoJSON por departamento; 88 circuitos repartidos en 6 familias (Libro, Sonoro, Patrimonio, Escénico, Nodos Mercados, Nodos BICN), cada una con su color y su pestaña de "tipo de circuito".
- **Ecosistema de circulación** — carrusel paginado de iniciativas/nodos culturales.
- **Ventana internacional** (`InternacionalizacionPage`) — sección de eventos internacionales **cargada bajo demanda** (`React.lazy` + `Suspense`) para aligerar el bundle inicial. Los datos salen de `client/public/data/eventosInternacionales.json`, que genera el scraper tras la aprobación humana; el array embebido en `src/data/` queda como respaldo si el JSON no está.
- **Auto-scraper de convocatorias** (`scraper/`) — detecta convocatorias internacionales nuevas una vez por semana y las deja en un Excel de cola. **Nada se publica sin que una persona lo apruebe.** Extracción determinista, sin IA en tiempo de ejecución. Ver [el plan](docs/PLAN-AUTOSCRAPER-CONVOCATORIAS.md) y [el README del scraper](scraper/README.md).
- **Accesibilidad** — barra de accesibilidad flotante y semántica orientada a grado AA (NTC 5854).

---

## Stack tecnológico

| Capa | Tecnología |
|------|------------|
| Lenguaje | TypeScript 5 |
| UI | React 18 (hooks funcionales) |
| Enrutado | React Router 6 |
| Build / dev server | Vite 5 |
| Mapas | Leaflet 1.9 + react-leaflet 4 |
| HTTP | Axios |
| Estilos | CSS puro modularizado por sección (sin frameworks de UI) |
| Backend | ASP.NET Core 10 (LTS) + C# |
| Auto-scraper | Python 3.12 · requests + BeautifulSoup + feedparser · Playwright solo donde hace falta JS · openpyxl |
| Seguridad backend | Cabeceras de seguridad propias + CORS |
| Despliegue | Vercel (frontend) · IIS / Azure App Service (backend) |

Sin librerías de UI externas (sin Tailwind, Bootstrap ni Material UI): el sistema de diseño es propio.

---

## Requisitos previos

- **Node.js 18 o superior** (recomendado 20 LTS) y **npm 9+** — para el frontend.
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

### Frontend (puerto 5173)

```bash
cd client
npm install
npm run dev
```

Abrir en el navegador: <http://localhost:5173>

### Backend (puerto 3000) — opcional

```bash
cd server
dotnet run
```

El cliente proxea automáticamente las llamadas a `/api` hacia `http://localhost:3000` (configurado en `client/vite.config.ts`), por lo que no hay que tocar URLs en el frontend. Si el puerto 3000 está ocupado, levanta el backend en otro (variable de entorno `PORT`, o `appsettings.Development.json`) y apunta el proxy creando `client/.env.local` con `API_PROXY_TARGET=http://localhost:4001` (ese archivo está ignorado por Git).

---

## Scripts disponibles

Cliente (`client/`, npm):

| Script | Qué hace |
|--------|----------|
| `npm run dev` | Vite dev server con HMR |
| `npm run build` | `tsc` + `vite build` → `client/dist/` |
| `npm run preview` | Sirve el build de producción |
| `npm run lint` / `lint:fix` | ESLint (con autofix) |
| `npm run format` / `format:check` | Prettier (escribe / verifica) |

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
├── client/                          # Frontend (React + Vite)
│   ├── index.html
│   ├── vite.config.ts               # Proxy /api → :3000, alias @ → src, chunks react/leaflet
│   ├── tsconfig.json
│   ├── eslint.config.js             # ESLint 9 flat config (jsx-a11y, react-hooks)
│   ├── public/data/                 # GeoJSON del mapa: circuitos.geojson (espacios), rutas_lineas.geojson, municipios_circuitos.geojson (polígonos DANE)
│   └── src/
│       ├── assets/
│       │   ├── images/              # bailarines.jpg (fondo)
│       │   └── logos/               # SVG de los sistemas (sipa, sinic, sia, …)
│       ├── components/
│       │   ├── tirillaF.tsx         # Barra de logos (dock magnético + carrusel)
│       │   ├── headerMincultura.tsx # Header institucional
│       │   ├── footerMincultura.tsx # Footer institucional
│       │   ├── accesibilidadBar.tsx # Barra de accesibilidad flotante
│       │   ├── ecosistema.tsx       # Carrusel paginado del ecosistema
│       │   └── TIRILLA_F_README.md  # Documentación técnica del componente
│       ├── data/                    # Datasets locales (fuente de datos inicial)
│       │   ├── sistemasDemo.ts      # Sistemas + logos SVG inline
│       │   ├── eventosInternacionales.ts
│       │   ├── iniciativas.ts
│       │   ├── circuitosPropuestos.ts  # Circuitos del mapa (88, en 6 familias): municipio → espacio cultural real
│       │   └── nodosCulturales.ts
│       ├── pages/
│       │   ├── Home.tsx             # Compone la landing y conmuta vistas
│       │   ├── HomeLanding.tsx      # Vista principal
│       │   ├── MapaCirculacion.tsx  # Mapa Leaflet de circulación
│       │   └── InternacionalizacionPage.tsx  # Ventana internacional (lazy)
│       ├── styles/                  # CSS modularizado por sección
│       │   ├── base.css
│       │   ├── tirillaF.css
│       │   ├── footer.css
│       │   ├── homeLanding.css
│       │   ├── mapaCirculacion.css
│       │   └── internacionalizacion.css
│       ├── types/index.ts           # Tipos de dominio (Sistema, Usuario)
│       ├── App.tsx                  # Rutas
│       ├── main.tsx                 # Punto de entrada
│       └── index.css                # Orquesta los parciales de styles/ vía @import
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

- **Composición de la vista.** `App.tsx` enruta `/` a `Home`. `Home` compone header, `HomeLanding`, `TirillaF` y footer, y conmuta entre la vista *landing* y la *ventana internacional* mediante estado local. La ventana internacional se importa con `React.lazy`, difiriendo su código y su dataset del bundle inicial.
- **Alias de imports.** `@` apunta a `client/src` (configurado en Vite y en `tsconfig`), p. ej. `import TirillaF from '@/components/tirillaF'`.
- **Logos SVG inline.** Los logos se importan como texto crudo (`?raw`) y se inyectan en el DOM, heredando color vía `currentColor`. Ver `data/sistemasDemo.ts`.
- **Estilos.** `index.css` solo orquesta, vía `@import`, los parciales de `src/styles/` divididos por sección; el CSS compilado es equivalente al monolito previo.
- **Code-splitting.** En `vite.config.ts`, `manualChunks` separa `react`/`react-router` y `leaflet`/`react-leaflet` en chunks propios para mejorar el cacheo.
- **Circuitos del mapa.** `data/circuitosPropuestos.ts` define cada circuito (recorrido, nodo principal y sus municipios) — 88 circuitos en 6 familias: Circuito Libro (40), Circuito Sonoro (13), Circuito Patrimonio (9), Circuito Escénico (9), Nodos Mercados populares (7) y Nodos BICN (10). Cada familia es una entrada de `CIRCUITO_CONFIG` en `MapaCirculacion.tsx` (color, etiqueta de la pestaña «tipo de circuito»); sumar una familia nueva no pide más cambio de código que esa entrada, siempre que sus circuitos sigan el mismo modelo Región → Subregión → Circuito → Nodo → Recorrido. Cada municipio se ancla a **un** espacio cultural real de `public/data/circuitos.geojson` mediante `espacioId` (biblioteca, casa de la cultura, teatro...), y de ese mismo espacio salen el marcador, la parada de la ruta, la tarjeta y la lista «Puntos del circuito»: primero se busca un espacio del tipo propio de la familia en ese municipio; si no hay, el mejor espacio real de cualquier tipo que exista en ese mismo municipio; nunca se usa un espacio de otro municipio. Para los municipios sin ningún espacio cultural en el dataset (8 casos: Barranquilla, Bucaramanga, Medellín, Plato, Chiquinquirá, Orocué, Cravo Norte, Fonseca), el ancla es un punto sintético en el centroide real de su polígono municipal del DANE, con `circuito: 'Centroide municipal'` y una `fuente` que lo deja explícito — nunca se inventa un edificio. Las rutas (`rutas_lineas.geojson`) usan geometría de carretera calculada con OSRM sobre OpenStreetMap, enlazadas por el texto del recorrido (donde no hay vía real, la geometría es una línea recta entre paradas, sin distancia/tiempo inventados — `geometria_fuente: 'recta (sin ruta vial)'`); los polígonos de municipio (`municipios_circuitos.geojson`, 171 en total) son del DANE (MGN 2021). Un circuito puede tener de 1 a 4 paradas (los de un solo nodo, como Vaupés o Medellín-Escénico, no tienen ruta que dibujar). En desarrollo, `verificarAnclas()` avisa por consola si algún `espacioId` dejó de coincidir con su espacio (p. ej. al regenerar `circuitos.geojson`).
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

Los dos endpoints de `/api/internacional` **no son desplegables tal como están**: la API escucha solo en loopback (`Program.cs`) y no tiene autenticación, y el endpoint lanza un proceso del sistema. Por eso el botón que los usa solo se renderiza en desarrollo, no aceptan ningún parámetro del cliente y admiten un único trabajo concurrente. Habilitarlos en producción exige antes LDAP/SSO y Ethical Hacking (DI-GSI-010). El disparador de producción, hoy, es la tarea semanal de Windows.

Tipo `Sistema` (`client/src/types/index.ts`):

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

El frontend se despliega en **Vercel**, importando el repositorio con **Root Directory = `client`** (en "Import Project" → "Import single project" sobre la carpeta `client`, no sobre la raíz del monorepo ni el preset "Services"). Con eso, Vercel detecta Vite solo y usa el `build` de `client/package.json` (`tsc && vite build`) y su salida (`dist`) sin configuración adicional — no hace falta un `vercel.json`: si existe uno en la raíz con rutas tipo `cd client && ...`, choca con el Root Directory ya puesto en `client` (intenta entrar a `client/client`) y el build falla.

**El backend .NET no corre en Vercel** (sus runtimes son Node, Python, Go y Ruby). Va en IIS con el ASP.NET Core Hosting Bundle, o en Azure App Service:

```bash
cd server
dotnet publish -c Release -o publish
```

El contenido de `server/publish/` es lo que se copia al servidor. En IIS hay que tener instalado el **ASP.NET Core Hosting Bundle 10** en la máquina destino.

Para infraestructura propia del Ministerio (IIS / Nginx / Apache), basta servir el contenido estático de `client/dist` tras `npm run build`, con el backend publicado detrás del servidor de aplicación correspondiente. Todo intercambio debe ir sobre SSL/TLS.

---

## Calidad de código

- **ESLint 9** (flat config) con `typescript-eslint`; en el cliente además `jsx-a11y` y `react-hooks`.
- **Prettier** + **EditorConfig** + `.gitattributes` (finales de línea LF) para estilo consistente.
- Antes de subir cambios: en `client/`, `npm run lint` y `npm run format:check` deben pasar en verde; en `server/`, `dotnet build` (sin advertencias, el proyecto las trata como errores) y `dotnet format --verify-no-changes`.

---

## Convenciones

- Español para nombres de dominio/negocio, inglés para código técnico.
- Componentes en `PascalCase`; archivos en `camelCase`.
- Sin comentarios obvios; comentar solo el *porqué* no evidente.
- Sin librerías de UI externas hasta consolidar el sistema de diseño institucional.
- Documentación en español.

---

## Documentación adicional

- [Documentación técnica del componente TirillaF](client/src/components/TIRILLA_F_README.md)
- [Contexto institucional y lineamientos del Ministerio](docs/CONTEXTO-INSTITUCIONAL.md)
- [Plan del auto-scraper de convocatorias](docs/PLAN-AUTOSCRAPER-CONVOCATORIAS.md) — diseño, las fuentes Nivel A validadas con peticiones reales, y los riesgos con su arreglo
- [README del scraper](scraper/README.md) — comandos, el ciclo detectar → aprobar → publicar, y lo que el scraper nunca hace
- `CIRCUITOS OCT. 8.docx` (raíz del repo) — el documento fuente de los circuitos, con comentarios de Word anotando qué se construyó en el mapa por sección, los casos límite verificados (nombres oficiales, departamentos, tramos sin vía) y por qué algunas secciones (Circuito Museológico, Nodos arqueológicos, Festivales) no se convirtieron en circuitos del mapa.
