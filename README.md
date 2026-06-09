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
- **Mapa de circulación** (`MapaCirculacion`) — mapa interactivo de Colombia con **Leaflet / react-leaflet** y capas GeoJSON por departamento.
- **Ecosistema de circulación** — carrusel paginado de iniciativas/nodos culturales.
- **Ventana internacional** (`InternacionalizacionPage`) — sección de eventos internacionales **cargada bajo demanda** (`React.lazy` + `Suspense`) para aligerar el bundle inicial.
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
| Backend | Node.js + Express 4 + TypeScript |
| Seguridad backend | Helmet + CORS |
| Despliegue | Vercel (frontend) |

Sin librerías de UI externas (sin Tailwind, Bootstrap ni Material UI): el sistema de diseño es propio.

---

## Requisitos previos

- **Node.js 18 o superior** (recomendado 20 LTS) y **npm 9+**.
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
npm install
cp .env.example .env        # En Windows PowerShell: Copy-Item .env.example .env
npm run dev
```

El cliente proxea automáticamente las llamadas a `/api` hacia `http://localhost:3000` (configurado en `client/vite.config.ts`), por lo que no hay que tocar URLs en el frontend.

---

## Scripts disponibles

Ambos paquetes (`client/` y `server/`) exponen los mismos comandos de calidad:

| Script | Cliente | Servidor |
|--------|---------|----------|
| `npm run dev` | Vite dev server con HMR | `ts-node-dev` con recarga |
| `npm run build` | `tsc` + `vite build` → `client/dist/` | `tsc` → `server/dist/` |
| `npm run preview` | Sirve el build de producción | — |
| `npm start` | — | `node dist/index.js` |
| `npm run lint` | ESLint | ESLint |
| `npm run lint:fix` | ESLint con autofix | ESLint con autofix |
| `npm run format` | Prettier (escribe) | Prettier (escribe) |
| `npm run format:check` | Prettier (verifica) | Prettier (verifica) |

---

## Variables de entorno

Backend — copiar `server/.env.example` a `server/.env`:

| Variable | Por defecto | Descripción |
|----------|-------------|-------------|
| `PORT` | `3000` | Puerto del servidor Express |
| `CLIENT_URL` | `http://localhost:5173` | Origen permitido por CORS |
| `NODE_ENV` | `development` | Entorno de ejecución |

Los archivos `.env` están ignorados por Git y **nunca** deben subirse al repositorio.

---

## Estructura del proyecto

```
landingcircularutas/
├── client/                          # Frontend (React + Vite)
│   ├── index.html
│   ├── vite.config.ts               # Proxy /api → :3000, alias @ → src, chunks react/leaflet
│   ├── tsconfig.json
│   ├── eslint.config.js             # ESLint 9 flat config (jsx-a11y, react-hooks)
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
├── server/                          # Backend (Express + TypeScript)
│   ├── .env.example
│   ├── tsconfig.json
│   ├── eslint.config.mjs
│   └── src/
│       ├── config/sistemas.json     # Lista de sistemas servida por la API
│       ├── controllers/sistemasController.ts
│       ├── routes/sistemas.ts
│       └── index.ts                 # Entry point — puerto 3000
│
├── docs/
│   └── CONTEXTO-INSTITUCIONAL.md     # Infraestructura y lineamientos del Ministerio
│
├── vercel.json                      # Configuración de despliegue (build del cliente)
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

---

## API del backend

Servidor Express en `http://localhost:3000`. Endurecido con Helmet y CORS restringido a `CLIENT_URL`.

| Método | Ruta | Descripción | Respuesta |
|--------|------|-------------|-----------|
| `GET` | `/api/health` | Healthcheck | `{ "status": "ok", "timestamp": "<ISO>" }` |
| `GET` | `/api/sistemas` | Lista de sistemas institucionales | Array de `Sistema` desde `config/sistemas.json` |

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

El frontend se despliega en **Vercel**. La configuración (`vercel.json`) instala y construye el cliente y publica `client/dist`:

```json
{
  "installCommand": "cd client && npm install",
  "buildCommand": "cd client && npm run build",
  "outputDirectory": "client/dist"
}
```

Para infraestructura propia del Ministerio (IIS / Nginx / Apache), basta servir el contenido estático de `client/dist` tras `npm run build`, y desplegar el backend (`server/dist` con `npm run build && npm start`) detrás del servidor de aplicación correspondiente. Todo intercambio debe ir sobre SSL/TLS.

---

## Calidad de código

- **ESLint 9** (flat config) con `typescript-eslint`; en el cliente además `jsx-a11y` y `react-hooks`.
- **Prettier** + **EditorConfig** + `.gitattributes` (finales de línea LF) para estilo consistente.
- Antes de subir cambios: `npm run lint` y `npm run format:check` en el paquete tocado deben pasar en verde.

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
