import { useState, useMemo, useEffect, useCallback, useRef, memo, Fragment } from 'react'
import {
  MapContainer,
  TileLayer,
  CircleMarker,
  Marker,
  Polyline,
  Tooltip,
  GeoJSON,
  useMap,
} from 'react-leaflet'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import type { Feature, FeatureCollection, LineString, Point } from 'geojson'
import {
  entidades,
  rutas,
  TIPO_CONFIG,
  type TipoEntidad,
  type EntidadCultural,
} from '@/data/nodosCulturales'
import {
  CIRCUITOS_PROPUESTOS,
  DEPARTAMENTOS_REGION,
  LIMITES_REGION,
  verificarAnclas,
  type CircuitoPropuesto,
} from '@/data/circuitosPropuestos'

// Bounds de Colombia para el centrado automático
const COLOMBIA_BOUNDS: [[number, number], [number, number]] = [
  [1.5, -79.0],
  [14.2, -66.8],
]

// Normaliza nombre de departamento para comparación
function normDept(s: string) {
  return s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\./g, '').trim()
}

// Nombres del GeoJSON → nuestros nombres (casos especiales)
const DEPT_MAP: Record<string, string> = {
  bogota: 'Cundinamarca',
  'bogota dc': 'Cundinamarca',
  'distrito capital': 'Cundinamarca',
  'archipielago de san andres': 'San Andrés y Providencia',
  'san andres providencia y santa catalina': 'San Andrés y Providencia',
}

function resolverDept(rawName: string, deptsSinDatos: Set<string>): string | null {
  const norm = normDept(rawName)
  const mapped = DEPT_MAP[norm]
  if (mapped) return mapped
  return [...deptsSinDatos].find(d => normDept(d) === norm) ?? null
}

type CapaActiva = TipoEntidad | 'general'
type VistaActiva = 'mapa' | 'grafico' | 'tabla'

// ── Circuitos reales (Espacios_Capas_con_ruta.xlsx + tabla_circuitos.xlsx) ──
interface EspacioCircuito {
  id: string
  nombre: string
  tipo_lugar: string
  descripcion: string | null
  direccion: string | null
  departamento: string
  municipio: string
  divipola: number
  circuito: string
  region: string
  ruta: string | null
  ruta_detalle: string
  fuente: string | null
  lat: number
  lng: number
}

// Lineas de ruta (snapshot de coordenadas por municipio tomado de la lista
// publica 'Rutas' de produccion, ver Datos de mapa/rutas_coordenadas_snapshot_produccion_20261007.json)
interface Tramo {
  origen: string
  destino: string
  distancia_km: number
  duracion_min: number
  velocidad_kmh: number
  tipo_via: string
  via_principal: string | null
  // Índices [i0..i1] de este tramo dentro de `puntos` (la polilínea de la
  // ruta) -- permiten resaltar exactamente el tramo sin adivinar por cercanía.
  i0?: number
  i1?: number
}

interface RutaLinea {
  circuito: string
  region: string
  ruta: string
  paradas: string[]
  orden_completo: boolean
  geometria_fuente: 'osrm (red OpenStreetMap)' | 'recta (sin ruta vial)'
  distancia_km: number | null
  duracion_min: number | null
  tramos: Tramo[] | null
  puntos: [number, number][] // [lat, lng]
}

// Los tramos no traen su propia geometría (solo origen/destino/distancia/
// tipo de vía) -- para resaltar SOLO un tramo en el mapa, se recorta el
// tramo real de `puntos` buscando el punto más cercano a cada parada. No
// inventa trazado: usa el mismo camino real (OSRM) que ya dibuja la ruta
// completa, solo que acotado.
function indicePuntoMasCercano(puntos: [number, number][], lat: number, lng: number): number {
  let mejorIndice = 0
  let mejorDistancia = Infinity
  puntos.forEach(([pLat, pLng], i) => {
    const d = Math.hypot(pLat - lat, pLng - lng)
    if (d < mejorDistancia) {
      mejorDistancia = d
      mejorIndice = i
    }
  })
  return mejorIndice
}

// Total que se muestra de una ruta: la suma de sus tramos tal como se ven listados
// (km con un decimal, minutos enteros), para que las cuentas cuadren a simple vista --
// el total crudo de OSRM puede diferir en 0,1 km o 1 min solo por redondeo.
function totalesDeRuta(ruta: RutaLinea | null): { km: number; min: number } | null {
  if (!ruta) return null
  const tramos = ruta.tramos
  if (!tramos || tramos.length === 0) {
    // Ruta recta sin carretera: no hay distancia ni tiempo en carro que mostrar.
    if (ruta.distancia_km == null || ruta.duracion_min == null) return null
    return { km: ruta.distancia_km, min: Math.round(ruta.duracion_min) }
  }
  return {
    km: Math.round(tramos.reduce((suma, t) => suma + t.distancia_km, 0) * 10) / 10,
    min: tramos.reduce((suma, t) => suma + Math.round(t.duracion_min), 0),
  }
}

const CIRCUITO_CONFIG: Record<string, { color: string; label: string }> = {
  'Circuito Patrimonio': { color: '#B45309', label: 'Patrimonio' },
  'Circuito Libro': { color: '#0EA5E9', label: 'Libro' },
  'Circuito Sonoro': { color: '#DB2777', label: 'Sonoro' },
  'Circuito Escénico': { color: '#7C3AED', label: 'Escénico' },
  'Nodos Mercados': { color: '#CA8A04', label: 'Mercados' },
  'Nodos BICN': { color: '#0D9488', label: 'Nodos BICN' },
}

const DEFAULT_CIRCUITO_PATH: L.PathOptions = {
  fillColor: '#999',
  color: '#fff',
  weight: 0.5,
  fillOpacity: 0.85,
}
const CIRCUITO_PATH_OPTIONS: Record<string, L.PathOptions> = Object.fromEntries(
  Object.entries(CIRCUITO_CONFIG).map(([key, cfg]) => [
    key,
    { fillColor: cfg.color, color: '#fff', weight: 0.5, fillOpacity: 0.85 },
  ])
)

// Capa memoizada: solo vuelve a renderizar si cambia el array `circuitos`
// (no con dept/capa/panMode/sidebarTab/vista, que viven en el componente padre).
const CircuitosLayer = memo(function CircuitosLayer({
  circuitos,
}: {
  circuitos: EspacioCircuito[]
}) {
  return (
    <>
      {circuitos.map(c => (
        <CircleMarker
          key={c.id}
          center={[c.lat, c.lng]}
          radius={4}
          pathOptions={CIRCUITO_PATH_OPTIONS[c.circuito] ?? DEFAULT_CIRCUITO_PATH}
        >
          <Tooltip direction="top" offset={[0, -4]}>
            <strong>{c.nombre}</strong>
            <br />
            {CIRCUITO_CONFIG[c.circuito]?.label ?? c.circuito} · {c.municipio} ({c.region})
            <br />
            {c.ruta_detalle}
          </Tooltip>
        </CircleMarker>
      ))}
    </>
  )
})

const RUTA_LINE_OPTIONS: Record<string, L.PathOptions> = Object.fromEntries(
  Object.entries(CIRCUITO_CONFIG).map(([key, cfg]) => [
    key,
    { color: cfg.color, weight: 2.5, opacity: 0.75, dashArray: '8 6' },
  ])
)
const RUTA_LINE_SIN_VIA: L.PathOptions = {
  color: '#999',
  weight: 2,
  opacity: 0.5,
  dashArray: '5 5',
}

// Capa memoizada de rutas como lineas, mismo criterio que CircuitosLayer.
const RutasLineasLayer = memo(function RutasLineasLayer({ rutas }: { rutas: RutaLinea[] }) {
  return (
    <>
      {rutas.map((r, i) => {
        const esReal = r.geometria_fuente === 'osrm (red OpenStreetMap)'
        const pathOptions = esReal
          ? (RUTA_LINE_OPTIONS[r.circuito] ?? {
              color: '#999',
              weight: 2.5,
              opacity: 0.75,
              dashArray: '8 6',
            })
          : RUTA_LINE_SIN_VIA
        return (
          <Polyline
            key={`${r.circuito}-${r.ruta}-${i}`}
            positions={r.puntos}
            pathOptions={pathOptions}
          >
            <Tooltip sticky>
              <strong>{CIRCUITO_CONFIG[r.circuito]?.label ?? r.circuito}</strong> · {r.region}
              <br />
              {r.paradas.join(' → ')}
              {esReal && r.distancia_km != null && r.duracion_min != null && (
                <>
                  <br />
                  {r.distancia_km} km · {Math.round(r.duracion_min)} min en carro
                </>
              )}
              {esReal && r.tramos && r.tramos.length > 0 && (
                <table className="mcirc__ruta-tramos">
                  <tbody>
                    {r.tramos.map((t, ti) => (
                      <tr key={ti}>
                        <td>
                          {t.origen} → {t.destino}
                        </td>
                        <td>{t.distancia_km} km</td>
                        <td>{t.tipo_via}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {!esReal && (
                <>
                  <br />
                  <em>
                    Sin conexión vial detectada (acceso fluvial/aéreo) — línea recta aproximada
                  </em>
                </>
              )}
              {r.orden_completo === false && (
                <>
                  <br />
                  <em>Orden aproximado — no todas las paradas se identificaron en el texto</em>
                </>
              )}
            </Tooltip>
          </Polyline>
        )
      })}
    </>
  )
})

// ── Circuitos propuestos: seleccionar -> sombrear municipios reales ──
// Seleccionar un circuito propuesto resalta sus municipios (polígono REAL del
// DANE, municipios_circuitos.geojson) y marca su nodo principal. Los
// circuitos (y el espacio de lectura que ancla cada municipio) viven en
// src/data/circuitosPropuestos.ts.

const CIRCUITO_PROPUESTO_COLOR = CIRCUITO_CONFIG['Circuito Libro'].color

// Nodo principal: punto con anillo alrededor (como un "centro" en el mapa).
// Paradas: insignia circular con un libro adentro (circuitos de lectura/libro).
// El nodo principal lleva un tono más oscuro del mismo color de la familia --
// con tantas cosas ancladas en ese mismo punto (ícono, su propia tarjeta, a
// veces su biblioteca), necesita distinguirse a simple vista del resto, pero
// sigue siendo reconocible como de la paleta de su tipo de circuito, no un
// azul fijo ajeno a Patrimonio/Sonoro/Escénico/Mercados/BICN.
function oscurecer(hex: string, cantidad: number): string {
  const n = parseInt(hex.slice(1), 16)
  const canal = (despl: number) =>
    Math.round(((n >> despl) & 255) * (1 - cantidad))
      .toString(16)
      .padStart(2, '0')
  return `#${canal(16)}${canal(8)}${canal(0)}`
}
function construirIconoNodo(principal: boolean, colorBase: string): L.DivIcon {
  const color = principal ? oscurecer(colorBase, 0.32) : colorBase
  const html = principal
    ? `<svg viewBox="0 0 24 24" width="42" height="42" xmlns="http://www.w3.org/2000/svg">
        <circle cx="12" cy="12" r="9.5" fill="none" stroke="${color}" stroke-width="2.5"/>
        <circle cx="12" cy="12" r="4" fill="${color}" stroke="white" stroke-width="1.5"/>
      </svg>`
    : `<svg viewBox="0 0 24 24" width="28" height="28" xmlns="http://www.w3.org/2000/svg">
        <circle cx="12" cy="12" r="11" fill="${color}" stroke="white" stroke-width="1.5"/>
        <g transform="translate(4.8,4.8) scale(0.6)" fill="none" stroke="white" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
          <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/>
          <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>
        </g>
      </svg>`
  const size = principal ? 42 : 28
  return L.divIcon({
    html,
    className: 'mcirc__nodo-propuesto-icon',
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    tooltipAnchor: [0, -size / 2],
  })
}
// Un par de íconos (principal/secundario) por cada familia de circuito, para no
// reconstruir el SVG en cada render -- mismo criterio que CIRCUITO_PATH_OPTIONS.
const ICONOS_NODO_POR_TIPO: Record<string, { principal: L.DivIcon; secundario: L.DivIcon }> =
  Object.fromEntries(
    Object.entries(CIRCUITO_CONFIG).map(([key, cfg]) => [
      key,
      {
        principal: construirIconoNodo(true, cfg.color),
        secundario: construirIconoNodo(false, cfg.color),
      },
    ])
  )

// Los datos vienen en MAYÚSCULAS ("BIBLIOTECA PÚBLICA MUNICIPAL DE SAN PELAYO"):
// pasa a "Título" como se escribe un nombre propio en español -- conectores
// (de, del, la, y...) en minúscula salvo al empezar el texto o una cita.
const CONECTORES_MINUSCULA = new Set(['de', 'del', 'la', 'las', 'los', 'el', 'y', 'e', 'en', 'con'])
const ARTICULOS = new Set(['el', 'la', 'los', 'las'])
function aTitulo(texto: string): string {
  return texto
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .trim()
    .toLocaleLowerCase('es')
    .replace(/[\p{L}\p{N}]+/gu, (palabra, desde: number, todo: string) => {
      // "8A", "3A", "12B": en una dirección la letra pegada al número va en mayúscula.
      if (/^\p{N}/u.test(palabra)) return palabra.toLocaleUpperCase('es')
      const empiezaFrase = desde === 0 || /["“«(]/.test(todo[desde - 1])
      // "de El Doncello", "de La Guajira": tras "de" el artículo es parte del topónimo.
      const delToponimo = ARTICULOS.has(palabra) && /(?:^|\s)de\s+$/.test(todo.slice(0, desde))
      if (!empiezaFrase && !delToponimo && CONECTORES_MINUSCULA.has(palabra)) return palabra
      return palabra[0].toLocaleUpperCase('es') + palabra.slice(1)
    })
}
const sinTildes = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
// "BIBLIOTECA PÚBLICA MUNICIPAL FRANCISCO PRADO VILLANUEVA" -> "Francisco
// Prado Villanueva" -- el tipo ya lo dice el ícono (libro) y la segunda línea
// de la tarjeta, sobra repetirlo. Lo mismo el "DE <municipio/departamento>"
// que a veces sigue ("... DE CERETÉ RAFAEL MILANÉS GARCÍA" -> "Rafael Milanés
// García"). Si tras quitarlo no queda un nombre propio ("... MUNICIPAL DE SAN
// PELAYO"), el título es el tipo con su lugar: "Biblioteca Municipal de San
// Pelayo". `lugares` = municipio y departamento del espacio.
function formatearNombreBiblioteca(nombreOriginal: string, lugares: string[]): string {
  const prefijoTipo = /^(?:CORPORACI[ÓO]N\s+)?(?:BIBLIOTECA\s+)?(?:P[ÚU]BLICA\s+)?/i
  const calificativo = /^(MUNICIPAL|DEPARTAMENTAL|DISTRITAL)\s+/i
  let resto = nombreOriginal.normalize('NFC').trim().replace(prefijoTipo, '')
  const tipo = calificativo.exec(resto)?.[1] ?? ''
  resto = resto.replace(calificativo, '')
  const conLugar = resto
  const normalizado = sinTildes(resto)
  for (const lugar of lugares) {
    const sinArticulo = sinTildes(lugar).replace(/^(?:la|el|los|las)\s+/, '')
    const escapado = sinArticulo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const prefijoLugar = new RegExp(`^de\\s+(?:(?:la|el|los|las)\\s+)?${escapado}(?![\\p{L}])`, 'u')
    const hallado = prefijoLugar.exec(normalizado)
    if (hallado) {
      resto = resto.slice(hallado[0].length).trim()
      break
    }
  }
  if (resto.length === 0) {
    return aTitulo(`Biblioteca ${tipo ? tipo + ' ' : ''}${conLugar}`.replace(/\s+/g, ' ').trim())
  }
  return aTitulo(resto)
}

// En la tabla de circuitos, la librería independiente de algunas subregiones dice
// "Verificar": es un pendiente del propio documento, no el nombre de una librería. El dato
// se guarda tal cual y aquí se lee como lo que es.
const esPendiente = (valor: string) => valor.trim().toLowerCase() === 'verificar'

// Segunda línea de la tarjeta y de la lista: "Biblioteca · Municipal". Si el NOMBRE
// dice "distrital" manda sobre la columna de descripción del dataset (que dice
// MUNICIPAL): antes el título y el subtítulo de la tarjeta se contradecían.
function subtituloEspacio(e: {
  nombre: string
  tipo_lugar: string
  descripcion: string | null
}): string {
  const calificativo = /\bDISTRITAL\b/i.test(e.nombre)
    ? 'Distrital'
    : e.descripcion
      ? aTitulo(e.descripcion)
      : ''
  return calificativo ? `${e.tipo_lugar} · ${calificativo}` : e.tipo_lugar
}

// Cuánto se "aleja" la tarjeta de su municipio, en píxeles de pantalla fijos
// -- no en grados geográficos. El punto de anclaje sigue siendo real (el
// propio municipio), pero el desplazamiento y la "colita" que lo conecta con
// la tarjeta son contenido de la tarjeta misma (texto/CSS), no una capa
// geográfica aparte: no cambian de tamaño con el zoom ni necesitan su propio
// cálculo de grados-por-pixel.
const BANDERIN_RADIO_PX = 115
// Caja con que los nombres de municipio esquivan una tarjeta (la real se monta
// después de la colocación, así que se estima): medidas reales 95-118 x 77-137 px,
// centrada a BANDERIN_RADIO_PX del municipio.
const TARJETA_BANDERIN_ANCHO_PX = 124
const TARJETA_BANDERIN_ALTO_PX = 142

// Las tarjetas de biblioteca (banderín) solo se muestran a partir de este
// zoom -- con el circuito completo a la vista (zoom 10-11, ver
// CircuitoZoomController) todas a la vez satura el mapa. Mismo nivel que ya
// se usa para "acercarse a este nodo" al hacer click, así que aparecen justo
// cuando el usuario llega ahí, no antes.
const ZOOM_TARJETAS_BIBLIOTECA = 13

// Ángulo (radianes) en el que "abre" cada municipio: opuesto a su vecino más
// cercano DENTRO del circuito, no al centroide general -- dos municipios
// cercanos entre sí (San Pelayo/Cereté, ~10km) pueden caer del mismo lado
// del centroide global y chocar si solo se mira "hacia afuera del conjunto".
// Alejarse del vecino más próximo separa consistentemente cada banderín del
// resto del circuito -- la mejor distribución posible sin cruzarlos.
function calcularAnguloBase(
  municipio: { lat: number; lng: number },
  resto: { lat: number; lng: number }[]
): number {
  let vecino: { lat: number; lng: number } | null = null
  let distMin = Infinity
  for (const otro of resto) {
    if (otro === municipio) continue
    const d = Math.hypot(otro.lng - municipio.lng, otro.lat - municipio.lat)
    if (d < distMin) {
      distMin = d
      vecino = otro
    }
  }
  if (!vecino) return 0
  const angulo = Math.atan2(municipio.lat - vecino.lat, municipio.lng - vecino.lng)
  // La etiqueta del nodo (NODO PRINCIPAL / nombre) siempre abre hacia arriba
  // y es ancha; un banderín que caiga "casi vertical" queda tapado detrás de
  // esa caja aunque se incline un poco. Si cae en esa franja, lo manda
  // derecho al lado (este u oeste, el más cercano al ángulo original) en vez
  // de solo recortarlo al borde de la franja.
  const FRANJA_MIN = (45 * Math.PI) / 180
  const FRANJA_MAX = (135 * Math.PI) / 180
  if (angulo > FRANJA_MIN && angulo < FRANJA_MAX) {
    return angulo < Math.PI / 2 ? 0 : Math.PI
  }
  return angulo
}

// Las tarjetas son altas (ícono + nombre + 2 líneas de datos reales), así
// que el "vecino más cercano" solo no basta cuando DOS municipios caen en
// ángulos parecidos aunque cada uno mire lejos del suyo (Cereté/Ciénaga de
// Oro, ~16km). Empuja cualquier par cercano que quede a menos de 55° entre
// sí, repartiendo la separación mitad y mitad.
function separarAngulosCercanos(
  municipios: { lat: number; lng: number; divipola: number }[],
  angulos: Map<number, number>
): void {
  const DIST_UMBRAL = 0.3 // ~33 km
  const SEP_MINIMA = (75 * Math.PI) / 180
  for (let iter = 0; iter < 3; iter++) {
    for (let i = 0; i < municipios.length; i++) {
      for (let j = i + 1; j < municipios.length; j++) {
        const a = municipios[i]
        const b = municipios[j]
        if (Math.hypot(a.lng - b.lng, a.lat - b.lat) > DIST_UMBRAL) continue
        const angA = angulos.get(a.divipola) ?? 0
        const angB = angulos.get(b.divipola) ?? 0
        let diff = angA - angB
        while (diff > Math.PI) diff -= 2 * Math.PI
        while (diff < -Math.PI) diff += 2 * Math.PI
        const falta = SEP_MINIMA - Math.abs(diff)
        if (falta > 0) {
          const signo = diff >= 0 ? 1 : -1
          angulos.set(a.divipola, angA + (signo * falta) / 2)
          angulos.set(b.divipola, angB - (signo * falta) / 2)
        }
      }
    }
  }
}

// anguloBase está en convención geográfica (0°=este, 90°=norte); la
// etiqueta y su colita viven en coordenadas de pantalla (Y crece hacia
// abajo), de ahí el signo invertido en offsetY/colaAnguloDeg.
function calcularBanderinPixeles(anguloBase: number): {
  offset: [number, number]
  direction: 'left' | 'right'
  colaLargoPx: number
  colaAnguloDeg: number
} {
  const offsetX = Math.cos(anguloBase) * BANDERIN_RADIO_PX
  const offsetY = -Math.sin(anguloBase) * BANDERIN_RADIO_PX
  return {
    offset: [offsetX, offsetY],
    direction: offsetX >= 0 ? 'right' : 'left',
    colaLargoPx: BANDERIN_RADIO_PX,
    colaAnguloDeg: (Math.atan2(-offsetY, -offsetX) * 180) / Math.PI,
  }
}

// La etiqueta "NODO PRINCIPAL" (≈76-104 x 25 px) va por defecto ARRIBA del
// ícono del nodo (42 px). Si ahí taparía otro marcador del circuito (p. ej. un
// municipio que queda justo al norte) o un tramo de la ruta, pasa al lado libre:
// abajo, derecha o izquierda, en ese orden de preferencia. Se decide en píxeles
// de pantalla, no en coordenadas, porque el choque depende del zoom y de la vista.
type DireccionEtiqueta = 'top' | 'bottom' | 'right' | 'left'
// Distancia mínima (px) que debe quedar entre dos elementos del mapa para no
// considerarlos en choque (marcadores, etiquetas, nombres).
const MARGEN_CHOQUE_PX = 4
// Aire que se le pide a la etiqueta del nodo respecto de la ruta.
const MARGEN_RUTA_ETIQUETA_NODO_PX = 10
// [x, y, ancho, alto] en píxeles de pantalla (cualquier origen consistente).
type Recta = [number, number, number, number]
type Punto = { x: number; y: number }
const rectaChocaRecta = (a: Recta, b: Recta, margen = MARGEN_CHOQUE_PX) =>
  a[0] < b[0] + b[2] + margen &&
  a[0] + a[2] + margen > b[0] &&
  a[1] < b[1] + b[3] + margen &&
  a[1] + a[3] + margen > b[1]
const rectaChocaCirculo = (rc: Recta, c: Punto & { r: number }, margen = MARGEN_CHOQUE_PX) => {
  const cx = Math.max(rc[0], Math.min(c.x, rc[0] + rc[2]))
  const cy = Math.max(rc[1], Math.min(c.y, rc[1] + rc[3]))
  return Math.hypot(c.x - cx, c.y - cy) < c.r + margen
}
const dentroDeRecta = (r: Recta, marco: Recta) =>
  r[0] >= marco[0] &&
  r[1] >= marco[1] &&
  r[0] + r[2] <= marco[0] + marco[2] &&
  r[1] + r[3] <= marco[1] + marco[3]
// ¿El segmento a-b toca el rectángulo r? (Liang-Barsky)
function segmentoToca(a: Punto, b: Punto, r: Recta): boolean {
  let t0 = 0
  let t1 = 1
  const dx = b.x - a.x
  const dy = b.y - a.y
  const p = [-dx, dx, -dy, dy]
  const q = [a.x - r[0], r[0] + r[2] - a.x, a.y - r[1], r[1] + r[3] - a.y]
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) {
      if (q[i] < 0) return false
      continue
    }
    const t = q[i] / p[i]
    if (p[i] < 0) {
      if (t > t1) return false
      if (t > t0) t0 = t
    } else {
      if (t < t0) return false
      if (t < t1) t1 = t
    }
  }
  return true
}
const ETIQUETA_NODO_ALTO_PX = 25
const ICONO_NODO_RADIO_PX = 21
const ICONO_SECUNDARIO_LADO_PX = 28
// Zona de los controles de zoom y de "mano" (arriba a la izquierda del mapa):
// nada del circuito debe quedar debajo.
const CONTROLES_MAPA_APROX: Recta = [10, 10, 36, 118]
// Aire entre el borde del ícono del nodo y su etiqueta: los 3 px del offset que
// damos + los 6 px de margen propio de .leaflet-tooltip-{top,bottom,left,right}.
// Medido con Leaflet real: queda en 9 px en las cuatro direcciones.
const OFFSET_AIRE_NODO_PX = 3
const MARGEN_TOOLTIP_LEAFLET_PX = 6
const AIRE_ETIQUETA_NODO_PX = OFFSET_AIRE_NODO_PX + MARGEN_TOOLTIP_LEAFLET_PX
// Offset de Leaflet por dirección: el tooltip del ícono ancla en su borde
// SUPERIOR (tooltipAnchor [0,-21]) y Leaflet suma ese ancla en todas las
// direcciones -- de ahí el 2r+3 de "bottom" y el +21 en right/left.
const OFFSET_ETIQUETA_NODO: Record<DireccionEtiqueta, [number, number]> = {
  top: [0, -OFFSET_AIRE_NODO_PX],
  bottom: [0, 2 * ICONO_NODO_RADIO_PX + OFFSET_AIRE_NODO_PX],
  right: [ICONO_NODO_RADIO_PX + OFFSET_AIRE_NODO_PX, ICONO_NODO_RADIO_PX],
  left: [-(ICONO_NODO_RADIO_PX + OFFSET_AIRE_NODO_PX), ICONO_NODO_RADIO_PX],
}
// Rectángulo de la etiqueta del nodo en cada dirección, con (px, py) = centro
// del ícono del nodo.
function rectasEtiquetaNodo(
  px: number,
  py: number,
  nombre: string
): Record<DireccionEtiqueta, Recta> {
  const ancho = nombre.length > 12 ? 108 : 80
  const alto = ETIQUETA_NODO_ALTO_PX
  const r = ICONO_NODO_RADIO_PX + AIRE_ETIQUETA_NODO_PX
  return {
    top: [px - ancho / 2, py - r - alto, ancho, alto],
    bottom: [px - ancho / 2, py + r, ancho, alto],
    right: [px + r, py - alto / 2, ancho, alto],
    left: [px - r - ancho, py - alto / 2, ancho, alto],
  }
}
// Lo que rodea al nodo al decidir dónde va su etiqueta (todo en px de pantalla):
// la vista visible, los controles del mapa y, si hay, la polilínea de la ruta.
type EntornoEtiquetaNodo = { vista: Recta; obstaculos: Recta[]; ruta: Punto[] | null }
const ORDEN_DIRECCIONES: DireccionEtiqueta[] = ['top', 'bottom', 'right', 'left']
function elegirDireccionEtiquetaNodo(
  nombre: string,
  nodo: Punto,
  otros: Punto[],
  entorno: EntornoEtiquetaNodo
): DireccionEtiqueta {
  const rectas = rectasEtiquetaNodo(nodo.x, nodo.y, nombre)
  // Un marcador "choca" si queda a menos de MARGEN_CHOQUE_PX de la etiqueta.
  const lado = ICONO_SECUNDARIO_LADO_PX / 2 + MARGEN_CHOQUE_PX
  // Costo de cada lado: tapar un marcador es lo peor; salirse de la vista o
  // caer bajo un control, casi igual; cada tramo de ruta que cruza suma poco; el
  // orden de preferencia (arriba primero) solo desempata.
  const costo = (d: DireccionEtiqueta) => {
    const rc = rectas[d]
    let c = ORDEN_DIRECCIONES.indexOf(d)
    c +=
      1000 *
      otros.filter(
        q =>
          q.x + lado > rc[0] &&
          q.x - lado < rc[0] + rc[2] &&
          q.y + lado > rc[1] &&
          q.y - lado < rc[1] + rc[3]
      ).length
    if (!dentroDeRecta(rc, entorno.vista)) c += 500
    if (entorno.obstaculos.some(o => rectaChocaRecta(rc, o))) c += 500
    if (entorno.ruta) {
      const caja: Recta = [
        rc[0] - MARGEN_RUTA_ETIQUETA_NODO_PX,
        rc[1] - MARGEN_RUTA_ETIQUETA_NODO_PX,
        rc[2] + 2 * MARGEN_RUTA_ETIQUETA_NODO_PX,
        rc[3] + 2 * MARGEN_RUTA_ETIQUETA_NODO_PX,
      ]
      for (let i = 1; i < entorno.ruta.length; i++) {
        if (segmentoToca(entorno.ruta[i - 1], entorno.ruta[i], caja)) c += 10
      }
    }
    return c
  }
  return ORDEN_DIRECCIONES.reduce((mejor, d) => (costo(d) < costo(mejor) ? d : mejor), 'top')
}

// ── Nombres de municipio sin choques ─────────────────────────────────
// Leaflet pone cada nombre en el centroide de su polígono. Eso sirve cuando el
// polígono es chico y su marcador cae lejos (Lorica, San Pelayo...), pero falla
// seguido: el centroide de un municipio grande o alargado (Uribia, Valledupar)
// cae FUERA de pantalla o de su propio contorno, y en otros el marcador, la
// etiqueta del nodo o la RUTA quedan justo encima del nombre. Regla: cada nombre
// se queda en su centroide si ahí está bien; si no, busca un lugar donde
//   1. esté dentro de la vista (con un margen) y no tape ni lo tape un marcador,
//      la etiqueta del nodo, un control del mapa u otro nombre (con aire entre
//      nombres, para que dos no se lean como una sola frase),
//   2. caiga dentro de SU polígono, con aire al contorno (no a caballo del límite
//      con otro municipio),
//   3. no lo cruce ni lo roce la ruta, y
//   4. no le caiga encima el puntito de otra biblioteca.
// Entre los lugares válidos toma el más cercano a su propio marcador, probando el
// nombre en una línea, en dos ("El Carmen / de Bolívar") y, si el polígono es
// diminuto, con una letra un punto más chica. Si no hay lugar perfecto se relajan
// las exigencias de a una (PASOS_NOMBRE), en el orden que menos estorba la
// lectura. Todo se calcula en píxeles de pantalla, al zoom y la vista actuales, en
// cada fin de movimiento, porque el choque depende de ambos.
const PASO_BUSQUEDA_PX = 8
const CELDA_PX = 4 // resolución de las máscaras de polígono, ruta y puntos
const MARGEN_ENTRE_NOMBRES_PX = 14
const MARGEN_VISTA_NOMBRES_PX = 16
const HOLGURA_RUTA_TOQUE_CELDAS = 1 // "toca la ruta": ~4-8 px a cada lado del trazo
const HOLGURA_RUTA_CERCA_CELDAS = 3 // "queda cerca de la ruta": ~12-16 px
const RADIO_PUNTO_FONDO_PX = 7 // puntito de otra biblioteca (radio 4) + aire
// Un nombre más cerca de OTRO marcador que del suyo se lee como del vecino: ese
// sitio solo se usa si no hay uno mejor (equivale a alejarlo tantos px de su ancla).
const PENALIZACION_NOMBRE_AMBIGUO_PX = 80

// Qué se le pide a un sitio candidato para un nombre. Los campos ausentes no se
// exigen. `cobInt` = fracción del nombre dentro del polígono ENCOGIDO una celda
// (o sea, con ~4 px de aire al contorno); `cob` = dentro del polígono sin encoger;
// `sinPegado` = a AIRE_NOMBRE_MARCADOR_PX o más de cualquier marcador.
type NivelNombre = {
  cobInt?: number
  cob?: number
  sinCercaRuta?: boolean
  sinRuta?: boolean
  sinPunto?: boolean
  sinPegado?: boolean
}
const AIRE_NOMBRE_MARCADOR_PX = 8
// De la más estricta a la más laxa. Se prefiere salirse un poco del polígono antes
// que quedar sobre la ruta, y ambas antes que ir a caballo del límite.
const NIVELES_NOMBRE: NivelNombre[] = [
  { cobInt: 0.97, sinCercaRuta: true, sinPunto: true, sinPegado: true },
  { cobInt: 0.9, sinCercaRuta: true, sinPunto: true, sinPegado: true },
  { cobInt: 0.8, sinCercaRuta: true, sinPunto: true, sinPegado: true },
  { cobInt: 0.7, sinCercaRuta: true, sinPunto: true, sinPegado: true },
  { cob: 0.9, sinRuta: true, sinPunto: true },
  { cob: 0.75, sinRuta: true, sinPunto: true },
  { cob: 0.9, sinRuta: true },
  { cob: 0.6, sinRuta: true },
  // Antes que aceptar que la ruta cruce el nombre (ilegible), se le deja salirse del
  // polígono: en municipios chicos y urbanos (Sutatenza, Tunja) el nombre no cabe
  // dentro, pero junto a su marcador se lee igual de bien.
  { sinRuta: true },
  { cob: 0.6 },
  {},
]
// Orden en que se prueba cada (nivel, tamaño de letra): en cada nivel primero la
// letra normal y luego la un punto más chica. Así la letra normal gana siempre que
// quepa con el mismo aire, pero un sitio limpio con letra chica le gana a uno donde
// la letra normal pisaría el contorno.
const PASOS_NOMBRE: { nivel: NivelNombre; compacto: boolean }[] = NIVELES_NOMBRE.flatMap(nivel => [
  { nivel, compacto: false },
  { nivel, compacto: true },
])
// Para dejar un nombre en el centroide que Leaflet le da (el estilo del ejemplo
// validado) en vez de buscarle otro sitio: bien adentro de su polígono, lejos de la
// ruta, de los puntitos y de los marcadores, y cerca de SU marcador (a lo sumo
// DISTANCIA_MAXIMA_CENTROIDE_PX y claramente más cerca que de cualquier otro: en el
// ejemplo cada nombre queda junto a su punto).
const NIVEL_CENTROIDE: NivelNombre = {
  cobInt: 0.95,
  sinCercaRuta: true,
  sinPunto: true,
  sinPegado: true,
}
const DISTANCIA_MAXIMA_CENTROIDE_PX = 140
const RAZON_MAXIMA_VECINO_CENTROIDE = 0.75

// Máscara de la pantalla en celdas de CELDA_PX: 1 = celda ocupada (dentro de un
// polígono, cerca de la ruta, bajo un puntito). Permite medir "cuánto del nombre
// cae adentro" o "si lo toca la ruta" con unas decenas de lecturas, sin recorrer
// cada vértice.
type Malla = { cols: number; filas: number; datos: Uint8Array }
const crearMalla = (ancho: number, alto: number): Malla => {
  const cols = Math.ceil(ancho / CELDA_PX)
  const filas = Math.ceil(alto / CELDA_PX)
  return { cols, filas, datos: new Uint8Array(cols * filas) }
}
// Celdas de la malla que toca la recta r (recortadas a la malla).
const celdasDe = (m: Malla, r: Recta) => ({
  c0: Math.max(0, Math.floor(r[0] / CELDA_PX)),
  c1: Math.min(m.cols - 1, Math.floor((r[0] + r[2]) / CELDA_PX)),
  f0: Math.max(0, Math.floor(r[1] / CELDA_PX)),
  f1: Math.min(m.filas - 1, Math.floor((r[1] + r[3]) / CELDA_PX)),
})
// Fracción de la recta r que cae en celdas marcadas.
function fraccionMarcada(m: Malla, r: Recta): number {
  const { c0, c1, f0, f1 } = celdasDe(m, r)
  let total = 0
  let marcadas = 0
  for (let f = f0; f <= f1; f++) {
    for (let c = c0; c <= c1; c++) {
      total++
      marcadas += m.datos[f * m.cols + c]
    }
  }
  return total === 0 ? 0 : marcadas / total
}
function hayMarca(m: Malla, r: Recta): boolean {
  const { c0, c1, f0, f1 } = celdasDe(m, r)
  for (let f = f0; f <= f1; f++) {
    for (let c = c0; c <= c1; c++) if (m.datos[f * m.cols + c]) return true
  }
  return false
}
// Marca las celdas cuyo centro cae dentro del polígono (regla par-impar, por filas).
// Vale también con huecos y con varias partes: cada anillo suma sus cruces.
function rellenarAnillos(m: Malla, anillos: Punto[][]) {
  const cruces: number[][] = Array.from({ length: m.filas }, () => [])
  for (const anillo of anillos) {
    for (let i = 0, j = anillo.length - 1; i < anillo.length; j = i++) {
      const a = anillo[j]
      const b = anillo[i]
      if (a.y === b.y) continue
      const [arriba, abajo] = a.y < b.y ? [a, b] : [b, a]
      const f0 = Math.max(0, Math.ceil(arriba.y / CELDA_PX - 0.5))
      const f1 = Math.min(m.filas - 1, Math.ceil(abajo.y / CELDA_PX - 0.5) - 1)
      for (let f = f0; f <= f1; f++) {
        const yc = (f + 0.5) * CELDA_PX
        cruces[f].push(arriba.x + ((yc - arriba.y) * (abajo.x - arriba.x)) / (abajo.y - arriba.y))
      }
    }
  }
  cruces.forEach((xs, f) => {
    xs.sort((p, q) => p - q)
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const c0 = Math.max(0, Math.ceil(xs[k] / CELDA_PX - 0.5))
      const c1 = Math.min(m.cols - 1, Math.ceil(xs[k + 1] / CELDA_PX - 0.5) - 1)
      for (let c = c0; c <= c1; c++) m.datos[f * m.cols + c] = 1
    }
  })
}
// La misma máscara encogida una celda por todos lados (8 vecinos): lo que queda
// marcado está al menos a ~4 px del contorno. Fuera de la malla se ignora, para
// no castigar al polígono que sigue más allá de la vista.
function encoger(m: Malla): Malla {
  const salida = crearMalla(m.cols * CELDA_PX, m.filas * CELDA_PX)
  for (let f = 0; f < m.filas; f++) {
    for (let c = 0; c < m.cols; c++) {
      if (!m.datos[f * m.cols + c]) continue
      let entera = true
      for (let df = -1; df <= 1 && entera; df++) {
        for (let dc = -1; dc <= 1; dc++) {
          const ff = f + df
          const cc = c + dc
          if (ff < 0 || cc < 0 || ff >= m.filas || cc >= m.cols) continue
          if (!m.datos[ff * m.cols + cc]) {
            entera = false
            break
          }
        }
      }
      if (entera) salida.datos[f * m.cols + c] = 1
    }
  }
  return salida
}
// Marca las celdas que toca la polilínea de la ruta, con `holgura` celdas de aire.
function marcarPolilinea(m: Malla, ruta: Punto[], holgura: number) {
  const ancho = m.cols * CELDA_PX
  const alto = m.filas * CELDA_PX
  const marcar = (x: number, y: number) => {
    const c = Math.floor(x / CELDA_PX)
    const f = Math.floor(y / CELDA_PX)
    for (let ff = Math.max(0, f - holgura); ff <= Math.min(m.filas - 1, f + holgura); ff++) {
      for (let cc = Math.max(0, c - holgura); cc <= Math.min(m.cols - 1, c + holgura); cc++) {
        m.datos[ff * m.cols + cc] = 1
      }
    }
  }
  for (let i = 1; i < ruta.length; i++) {
    const a = ruta[i - 1]
    const b = ruta[i]
    // Un segmento entero fuera de la vista no aporta.
    if (
      (a.x < 0 && b.x < 0) ||
      (a.y < 0 && b.y < 0) ||
      (a.x > ancho && b.x > ancho) ||
      (a.y > alto && b.y > alto)
    ) {
      continue
    }
    const pasos = Math.min(Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / (CELDA_PX / 2)), 20000)
    for (let s = 0; s <= pasos; s++) {
      const t = pasos === 0 ? 0 : s / pasos
      marcar(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t)
    }
  }
}
// Marca las celdas que toca un círculo de centro (x, y) y radio r.
function marcarCirculo(m: Malla, x: number, y: number, r: number) {
  const c0 = Math.max(0, Math.floor((x - r) / CELDA_PX))
  const c1 = Math.min(m.cols - 1, Math.floor((x + r) / CELDA_PX))
  const f0 = Math.max(0, Math.floor((y - r) / CELDA_PX))
  const f1 = Math.min(m.filas - 1, Math.floor((y + r) / CELDA_PX))
  for (let f = f0; f <= f1; f++) {
    for (let c = c0; c <= c1; c++) {
      const dx = (c + 0.5) * CELDA_PX - x
      const dy = (f + 0.5) * CELDA_PX - y
      if (Math.hypot(dx, dy) <= r + CELDA_PX / 2) m.datos[f * m.cols + c] = 1
    }
  }
}
// Todos los anillos (contornos y huecos, de todas las partes) de un polígono de
// Leaflet, sea cual sea la profundidad de getLatLngs() (Polygon o MultiPolygon).
function anillosDe(capa: L.Polygon): L.LatLng[][] {
  const salida: L.LatLng[][] = []
  const recorrer = (nivel: unknown) => {
    if (!Array.isArray(nivel) || nivel.length === 0) return
    if (nivel[0] instanceof L.LatLng) salida.push(nivel as L.LatLng[])
    else nivel.forEach(recorrer)
  }
  recorrer(capa.getLatLngs())
  return salida
}

// Formas en que puede mostrarse un nombre: en una línea o en dos ("El Carmen / de
// Bolívar") y con la letra normal o un punto más chica. Sigue siendo el mismo
// tooltip de Leaflet: solo cambia su contenido y un par de clases.
const CLASE_NOMBRE_DOS_LINEAS = 'mcirc__etiqueta-municipio--dos-lineas'
const CLASE_NOMBRE_COMPACTO = 'mcirc__etiqueta-municipio--compacto'
type VarianteNombre = { dosLineas: boolean; compacto: boolean; ancho: number; alto: number }
const escaparHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
// Parte el nombre en dos líneas lo más parejas posible; null si es de una sola palabra.
function partirNombreEnDos(nombre: string): [string, string] | null {
  const palabras = nombre.split(' ')
  let mejor: [string, string] | null = null
  let mejorLargo = Infinity
  for (let k = 1; k < palabras.length; k++) {
    const a = palabras.slice(0, k).join(' ')
    const b = palabras.slice(k).join(' ')
    const largo = Math.max(a.length, b.length)
    if (largo < mejorLargo) {
      mejorLargo = largo
      mejor = [a, b]
    }
  }
  return mejor
}
// Muestra el nombre en la forma pedida y devuelve lo que mide.
function mostrarNombre(
  tooltip: L.Tooltip,
  elemento: HTMLElement,
  nombre: string,
  dosLineas: boolean,
  compacto: boolean
): VarianteNombre {
  const partes = dosLineas ? partirNombreEnDos(nombre) : null
  tooltip.setContent(
    partes ? `${escaparHtml(partes[0])}<br>${escaparHtml(partes[1])}` : escaparHtml(nombre)
  )
  elemento.classList.toggle(CLASE_NOMBRE_DOS_LINEAS, partes !== null)
  elemento.classList.toggle(CLASE_NOMBRE_COMPACTO, compacto)
  return {
    dosLineas: partes !== null,
    compacto,
    ancho: elemento.offsetWidth,
    alto: elemento.offsetHeight,
  }
}

// Qué tan bien (o mal) queda un nombre en un sitio concreto.
type Medidas = {
  cob: number
  cobInt: number
  cercaRuta: boolean
  sobreRuta: boolean
  sobrePunto: boolean
  pegado: boolean
}
type Candidato = { x: number; y: number; d: number; medidas?: Medidas }
const cumpleNivel = (n: NivelNombre, m: Medidas) =>
  (n.cobInt === undefined || m.cobInt >= n.cobInt) &&
  (n.cob === undefined || m.cob >= n.cob) &&
  !(n.sinCercaRuta && m.cercaRuta) &&
  !(n.sinRuta && m.sobreRuta) &&
  !(n.sinPunto && m.sobrePunto) &&
  !(n.sinPegado && m.pegado)

type EtiquetaMunicipio = {
  tooltip: L.Tooltip
  elemento: HTMLElement
  nombre: string
  centro: L.LatLng
  ancla: Punto
  poligono: Malla
  interior: Malla
  caja: { x0: number; x1: number; y0: number; y1: number }
  // Formas posibles, de la preferida a la menos: una línea, dos, y las mismas con letra chica.
  variantes: VarianteNombre[]
  // Sitios posibles de cada forma (dentro del polígono, por cercanía al marcador).
  candidatos: (Candidato[] | null)[]
}

function acomodarEtiquetasMunicipio(
  map: L.Map,
  circuito: CircuitoPropuesto,
  direccionNodo: DireccionEtiqueta,
  ruta: [number, number][] | null,
  puntosFondo: [number, number][],
  tarjetas: Recta[],
  capas: Map<number, L.Polygon>,
  porDefecto: Map<number, L.LatLng>
) {
  const contenedor = map.getContainer()
  const caja = contenedor.getBoundingClientRect()
  const tam = map.getSize()
  const m = MARGEN_VISTA_NOMBRES_PX
  const vista: Recta = [m, m, tam.x - 2 * m, tam.y - 2 * m]

  const puntos = new Map(
    circuito.municipios.map(mu => [mu.divipola, map.latLngToContainerPoint([mu.lat, mu.lng])])
  )
  const circulos = circuito.municipios.map(mu => {
    const p = puntos.get(mu.divipola) as L.Point
    const esNodo = mu.divipola === circuito.nodoPrincipalDivipola
    return { x: p.x, y: p.y, r: esNodo ? ICONO_NODO_RADIO_PX : ICONO_SECUNDARIO_LADO_PX / 2 }
  })
  const obstaculos: Recta[] = []
  contenedor.querySelectorAll('.leaflet-control').forEach(el => {
    const b = el.getBoundingClientRect()
    obstaculos.push([b.x - caja.x, b.y - caja.y, b.width, b.height])
  })
  const nodo = circuito.municipios.find(mu => mu.divipola === circuito.nodoPrincipalDivipola)
  if (nodo) {
    const p = puntos.get(nodo.divipola) as L.Point
    obstaculos.push(rectasEtiquetaNodo(p.x, p.y, nodo.nombre)[direccionNodo])
  }
  // Las tarjetas de biblioteca (si están a la vista) se dibujan encima de lo que
  // quede bajo ellas: los nombres no deben caer ahí.
  obstaculos.push(...tarjetas)
  // Máscaras de lo que no conviene tener bajo un nombre: la ruta (tocándola y
  // cerca de ella) y los puntitos de las demás bibliotecas del mapa.
  let mallaRuta: Malla | null = null
  let mallaRutaCerca: Malla | null = null
  if (ruta && ruta.length > 1) {
    const enPantalla = ruta.map(p => map.latLngToContainerPoint(p))
    mallaRuta = crearMalla(tam.x, tam.y)
    marcarPolilinea(mallaRuta, enPantalla, HOLGURA_RUTA_TOQUE_CELDAS)
    mallaRutaCerca = crearMalla(tam.x, tam.y)
    marcarPolilinea(mallaRutaCerca, enPantalla, HOLGURA_RUTA_CERCA_CELDAS)
  }
  const mallaPuntos = crearMalla(tam.x, tam.y)
  for (const p of puntosFondo) {
    const q = map.latLngToContainerPoint(p)
    if (
      q.x > -RADIO_PUNTO_FONDO_PX &&
      q.y > -RADIO_PUNTO_FONDO_PX &&
      q.x < tam.x + RADIO_PUNTO_FONDO_PX &&
      q.y < tam.y + RADIO_PUNTO_FONDO_PX
    ) {
      marcarCirculo(mallaPuntos, q.x, q.y, RADIO_PUNTO_FONDO_PX)
    }
  }

  const colocadas: Recta[] = []
  const libre = (r: Recta) =>
    dentroDeRecta(r, vista) &&
    !obstaculos.some(o => rectaChocaRecta(r, o)) &&
    !circulos.some(c => rectaChocaCirculo(r, c)) &&
    !colocadas.some(o => rectaChocaRecta(r, o, MARGEN_ENTRE_NOMBRES_PX))

  const nombres = new Map(circuito.municipios.map(mu => [mu.divipola, mu.nombre]))
  const etiquetas: EtiquetaMunicipio[] = []
  for (const [divipola, capa] of capas) {
    const tooltip = capa.getTooltip()
    const elemento = tooltip?.getElement()
    const nombre = nombres.get(divipola)
    if (!tooltip || !elemento || !nombre || !map.hasLayer(capa)) continue
    if (!porDefecto.has(divipola)) porDefecto.set(divipola, tooltip.getLatLng() as L.LatLng)
    const centro = porDefecto.get(divipola) as L.LatLng
    // Se mide cada forma del nombre; al terminar queda en la normal (una línea).
    const variantes: VarianteNombre[] = []
    const variasPalabras = partirNombreEnDos(nombre) !== null
    const formas: [boolean, boolean][] = [
      [false, false],
      ...(variasPalabras ? ([[true, false]] as [boolean, boolean][]) : []),
      [false, true],
      ...(variasPalabras ? ([[true, true]] as [boolean, boolean][]) : []),
    ]
    for (const [dosLineas, compacto] of formas) {
      variantes.push(mostrarNombre(tooltip, elemento, nombre, dosLineas, compacto))
    }
    mostrarNombre(tooltip, elemento, nombre, false, false)
    const anillos = anillosDe(capa).map(a => a.map(ll => map.latLngToContainerPoint(ll)))
    const poligono = crearMalla(tam.x, tam.y)
    rellenarAnillos(poligono, anillos)
    // Caja del polígono, con un bucle (Math.min(...xs) revienta con cientos de miles de vértices).
    let x0 = Infinity
    let x1 = -Infinity
    let y0 = Infinity
    let y1 = -Infinity
    for (const anillo of anillos) {
      for (const q of anillo) {
        if (q.x < x0) x0 = q.x
        if (q.x > x1) x1 = q.x
        if (q.y < y0) y0 = q.y
        if (q.y > y1) y1 = q.y
      }
    }
    etiquetas.push({
      tooltip,
      elemento,
      nombre,
      centro,
      ancla: puntos.get(divipola) ?? map.latLngToContainerPoint(centro),
      poligono,
      interior: encoger(poligono),
      caja: { x0, x1, y0, y1 },
      variantes,
      candidatos: variantes.map(() => null),
    })
  }

  const rectaDe = (x: number, y: number, v: VarianteNombre): Recta => [
    x - v.ancho / 2,
    y - v.alto / 2,
    v.ancho,
    v.alto,
  ]
  // Caja de la tinta: el tooltip tiene relleno vertical (interlineado) donde no hay
  // letras, y que el contorno pase por ahí no se nota; en horizontal la caja ES el texto.
  const tinta = (r: Recta, v: VarianteNombre): Recta => {
    const relleno = v.dosLineas ? 1 : 3
    return [r[0], r[1] + relleno, r[2], r[3] - 2 * relleno]
  }
  const medir = (e: EtiquetaMunicipio, r: Recta, v: VarianteNombre): Medidas => ({
    cob: fraccionMarcada(e.poligono, tinta(r, v)),
    cobInt: fraccionMarcada(e.interior, tinta(r, v)),
    cercaRuta: mallaRutaCerca ? hayMarca(mallaRutaCerca, r) : false,
    sobreRuta: mallaRuta ? hayMarca(mallaRuta, r) : false,
    sobrePunto: hayMarca(mallaPuntos, r),
    pegado: circulos.some(c => rectaChocaCirculo(tinta(r, v), c, AIRE_NOMBRE_MARCADOR_PX)),
  })
  // Los demás marcadores del circuito (todos menos el del propio municipio).
  const vecinosDe = (e: EtiquetaMunicipio) =>
    circulos.filter(c => c.x !== e.ancla.x || c.y !== e.ancla.y)
  const colocar = (
    e: EtiquetaMunicipio,
    v: VarianteNombre,
    donde: L.LatLng,
    recta: Recta | null
  ) => {
    if (v.dosLineas || v.compacto)
      mostrarNombre(e.tooltip, e.elemento, e.nombre, v.dosLineas, v.compacto)
    e.tooltip.setLatLng(donde)
    if (recta) colocadas.push(recta)
  }
  // Las medidas de un sitio (cuánto cae adentro, si lo toca la ruta, si le cae un
  // puntito encima...) no dependen de los demás nombres: se calculan la primera
  // vez que hacen falta -- casi siempre basta con los más cercanos al marcador.
  const medidasDe = (e: EtiquetaMunicipio, v: VarianteNombre, c: Candidato): Medidas => {
    if (!c.medidas) c.medidas = medir(e, rectaDe(c.x, c.y, v), v)
    return c.medidas
  }
  // Sitios donde cabría el nombre en esa forma dentro de su polígono, del más
  // cercano al más lejano de su marcador.
  const candidatosDe = (e: EtiquetaMunicipio, i: number): Candidato[] => {
    const guardados = e.candidatos[i]
    if (guardados) return guardados
    const v = e.variantes[i]
    const vecinos = vecinosDe(e)
    const x0 = Math.max(e.caja.x0, vista[0] + v.ancho / 2)
    const x1 = Math.min(e.caja.x1, vista[0] + vista[2] - v.ancho / 2)
    const y0 = Math.max(e.caja.y0, vista[1] + v.alto / 2)
    const y1 = Math.min(e.caja.y1, vista[1] + vista[3] - v.alto / 2)
    const lista: Candidato[] = []
    for (let x = x0; x <= x1; x += PASO_BUSQUEDA_PX) {
      for (let y = y0; y <= y1; y += PASO_BUSQUEDA_PX) {
        if (
          !e.poligono.datos[Math.floor(y / CELDA_PX) * e.poligono.cols + Math.floor(x / CELDA_PX)]
        ) {
          continue
        }
        const propio = Math.hypot(x - e.ancla.x, y - e.ancla.y)
        const delVecino = vecinos.some(c => Math.hypot(x - c.x, y - c.y) < propio)
        lista.push({ x, y, d: propio + (delVecino ? PENALIZACION_NOMBRE_AMBIGUO_PX : 0) })
      }
    }
    lista.sort((a, b) => a.d - b.d)
    e.candidatos[i] = lista
    return lista
  }

  // 1) Se quedan en su centroide (como en el ejemplo validado) los nombres que ahí
  //    caben libres, bien adentro de su polígono y sin ruta ni puntitos encima.
  const pendientes: EtiquetaMunicipio[] = []
  for (const e of etiquetas) {
    const c0 = map.latLngToContainerPoint(e.centro)
    const r0 = rectaDe(c0.x, c0.y, e.variantes[0])
    const propio = Math.hypot(c0.x - e.ancla.x, c0.y - e.ancla.y)
    const delVecino = Math.min(...vecinosDe(e).map(c => Math.hypot(c0.x - c.x, c0.y - c.y)))
    const junto =
      propio <= DISTANCIA_MAXIMA_CENTROIDE_PX && propio <= RAZON_MAXIMA_VECINO_CENTROIDE * delVecino
    if (junto && cumpleNivel(NIVEL_CENTROIDE, medir(e, r0, e.variantes[0])) && libre(r0))
      colocar(e, e.variantes[0], e.centro, r0)
    else pendientes.push(e)
  }
  // 2) Los demás: el mejor sitio según los niveles de exigencia, probando las
  //    formas en orden; solo si ni así, donde Leaflet lo puso.
  for (const e of pendientes) {
    let puesto = false
    buscar: for (const paso of PASOS_NOMBRE) {
      for (let i = 0; i < e.variantes.length; i++) {
        const v = e.variantes[i]
        if (v.compacto !== paso.compacto) continue
        const hallado = candidatosDe(e, i).find(
          c => libre(rectaDe(c.x, c.y, v)) && cumpleNivel(paso.nivel, medidasDe(e, v, c))
        )
        if (hallado) {
          colocar(
            e,
            v,
            map.containerPointToLatLng([hallado.x, hallado.y]),
            rectaDe(hallado.x, hallado.y, v)
          )
          puesto = true
          break buscar
        }
      }
    }
    if (puesto) continue
    // Último recurso (mapa angosto, polígono casi fuera de la vista): ni el nivel más
    // laxo dejó un sitio libre. Se elige la forma y el sitio de menor "daño" DENTRO de
    // la vista -- el que menos se mete bajo íconos, controles y otros nombres --
    // en vez de dejar el nombre cortado o encima de un ícono donde Leaflet lo puso.
    let peor: { v: VarianteNombre; x: number; y: number; costo: number } | null = null
    for (const v of e.variantes) {
      for (let x = vista[0] + v.ancho / 2; x <= vista[0] + vista[2] - v.ancho / 2; x += 12) {
        for (let y = vista[1] + v.alto / 2; y <= vista[1] + vista[3] - v.alto / 2; y += 12) {
          const r = rectaDe(x, y, v)
          const med = medir(e, r, v)
          const costo =
            // Mismo aire real que usa el resto del algoritmo (AIRE_NOMBRE_MARCADOR_PX, ver
            // `pegado`) -- sin esto, un municipio diminuto (una isla, p. ej.) puede terminar
            // con el nombre tocando literalmente el borde del ícono: "sin choque" a 0 px de
            // margen no es lo mismo que "con aire".
            1000 * circulos.filter(c => rectaChocaCirculo(r, c, AIRE_NOMBRE_MARCADOR_PX)).length +
            600 * obstaculos.filter(o => rectaChocaRecta(r, o, 0)).length +
            400 * colocadas.filter(o => rectaChocaRecta(r, o, 0)).length +
            300 * (1 - med.cob) +
            (med.sobreRuta ? 150 : 0) +
            (med.sobrePunto ? 60 : 0) +
            0.5 * Math.hypot(x - e.ancla.x, y - e.ancla.y)
          if (!peor || costo < peor.costo) peor = { v, x, y, costo }
        }
      }
    }
    if (peor) {
      colocar(
        e,
        peor.v,
        map.containerPointToLatLng([peor.x, peor.y]),
        rectaDe(peor.x, peor.y, peor.v)
      )
    } else {
      colocar(e, e.variantes[0], e.centro, null)
    }
  }
}

const CircuitoPropuestoLayer = memo(function CircuitoPropuestoLayer({
  circuito,
  poligonos,
  espacios,
  rutaReal,
  mostrarRuta,
  segmentoResaltado,
  espacioMarcado,
  puntosFondo,
}: {
  circuito: CircuitoPropuesto
  espacios: EspacioCircuito[]
  poligonos: FeatureCollection | null
  rutaReal: RutaLinea | null
  mostrarRuta: boolean
  segmentoResaltado: [number, number][] | null
  espacioMarcado: string | null
  // Posición de las demás bibliotecas que el mapa dibuja como puntitos: los
  // nombres de municipio los esquivan.
  puntosFondo: [number, number][]
}) {
  const map = useMap()
  // Color de la familia de este circuito (Patrimonio/Libro/Sonoro/Escénico/
  // Mercados/BICN): tiñe el polígono de municipio, la ruta y el nodo -- nada
  // de esto debe quedar en un azul fijo ajeno al tipo de circuito activo.
  const colorFamilia = CIRCUITO_CONFIG[circuito.tipoCircuito]?.color ?? CIRCUITO_PROPUESTO_COLOR
  const iconosNodo = ICONOS_NODO_POR_TIPO[circuito.tipoCircuito] ?? ICONOS_NODO_POR_TIPO['Circuito Libro']
  // Zoom actual -- decide si ya toca mostrar las tarjetas de biblioteca
  // (ver ZOOM_TARJETAS_BIBLIOTECA).
  const [zoom, setZoom] = useState(() => map.getZoom())
  // Sube en cada fin de movimiento (zoom, vuelo o paneo): la colocación de los
  // nombres de municipio se rehace porque depende de la vista, no solo del zoom.
  const [vista, setVista] = useState(0)
  useEffect(() => {
    const onZoom = () => setZoom(map.getZoom())
    const onMoveEnd = () => setVista(v => v + 1)
    map.on('zoomend', onZoom)
    map.on('moveend', onMoveEnd)
    return () => {
      map.off('zoomend', onZoom)
      map.off('moveend', onMoveEnd)
    }
  }, [map])
  // Capas de polígono (una por municipio) y la posición original del nombre de
  // cada una, para poder volver a ella cuando el centroide queda libre.
  const capasMunicipio = useRef(new Map<number, L.Polygon>())
  const posicionesPorDefecto = useRef(new Map<number, L.LatLng>())
  // Ruta que cuenta como obstáculo para los textos (la del circuito, si se ve).
  const puntosRuta = mostrarRuta && rutaReal && rutaReal.puntos.length > 1 ? rutaReal.puntos : null
  // Lado de la etiqueta del nodo: se recalcula con el zoom y la vista (el choque
  // con los marcadores vecinos, la ruta o el borde del mapa cambia con ellos).
  const direccionEtiquetaNodo = useMemo(() => {
    const nodo = circuito.municipios.find(m => m.divipola === circuito.nodoPrincipalDivipola)
    if (!nodo) return 'top'
    const enPantalla = (lat: number, lng: number) => map.latLngToContainerPoint([lat, lng])
    const tam = map.getSize()
    return elegirDireccionEtiquetaNodo(
      nodo.nombre,
      enPantalla(nodo.lat, nodo.lng),
      circuito.municipios
        .filter(m => m.divipola !== nodo.divipola)
        .map(m => enPantalla(m.lat, m.lng)),
      {
        vista: [4, 4, tam.x - 8, tam.y - 8],
        obstaculos: [CONTROLES_MAPA_APROX],
        ruta: puntosRuta && puntosRuta.map(([lat, lng]) => enPantalla(lat, lng)),
      }
    )
    // `zoom` y `vista` no se usan dentro pero invalidan el cálculo: la posición
    // en pantalla de todo lo anterior cambia con ellos.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, circuito, puntosRuta, zoom, vista])
  // Al elegir un tramo desde la tabla, acerca el mapa a ESE tramo -- "para
  // conocer la ruta" pide verlo de cerca, no solo marcarlo mientras se ve
  // todo el circuito de lejos. Al volver a tocar ese mismo tramo (se
  // deselecciona, segmentoResaltado pasa a null) sale de nuevo al encuadre
  // del circuito completo -- mismo toggle que ya hace el click en un nodo.
  const haciaSegmentoRef = useRef(false)
  useEffect(() => {
    if (segmentoResaltado && segmentoResaltado.length >= 2) {
      haciaSegmentoRef.current = true
      const bounds = L.latLngBounds(segmentoResaltado)
      map.flyToBounds(bounds, { padding: [80, 80], maxZoom: 13, duration: 0.8 })
      return
    }
    if (haciaSegmentoRef.current) {
      haciaSegmentoRef.current = false
      const { center, zoom } = encuadreCircuito(map, circuito)
      map.flyTo(center, zoom, { duration: 0.8 })
    }
  }, [segmentoResaltado, map, circuito])
  // Renderer SVG propio: el mapa usa preferCanvas, y el contorno de
  // departamento (misma capa canvas) le roba el click/hover a estos polígonos
  // porque un <canvas> es un bloque opaco para eventos en TODA su área, no
  // solo donde pinta algo. Un <path> SVG solo capta eventos sobre su propia
  // forma, así que el resto del mapa (fuera de estos 4 municipios) no se ve
  // afectado y el polígono de encima (en DOM, montado después) gana el hit.
  const svgRenderer = useMemo(() => L.svg(), [])
  // Leaflet añade el renderer al mapa con el primer polígono y no lo quita solo: sin
  // esto quedaría un <svg> vacío (y sus listeners) por cada vez que se monta la capa.
  useEffect(() => {
    return () => {
      map.removeLayer(svgRenderer)
    }
  }, [map, svgRenderer])
  // La ruta y el tramo elegido van en ese mismo SVG, pero deben quedar ENCIMA de los
  // contornos de los polígonos: si un polígono se monta después (llega el archivo,
  // se cambia de circuito) se pintaría sobre la línea y la cortaría.
  const rutaRef = useRef<L.Polyline>(null)
  const segmentoRef = useRef<L.Polyline>(null)
  const divipolaSet = useMemo(() => new Set(circuito.municipios.map(m => m.divipola)), [circuito])
  const angulosBase = useMemo(() => {
    const mapa = new Map<number, number>()
    for (const m of circuito.municipios) {
      mapa.set(m.divipola, calcularAnguloBase(m, circuito.municipios))
    }
    separarAngulosCercanos(circuito.municipios, mapa)
    return mapa
  }, [circuito])
  const featuresFiltradas = useMemo(() => {
    if (!poligonos) return null
    return {
      ...poligonos,
      features: poligonos.features.filter(f =>
        divipolaSet.has((f.properties as { divipola?: number } | null)?.divipola ?? -1)
      ),
    }
  }, [poligonos, divipolaSet])

  // Colocación de nombres de municipio (ver acomodarEtiquetasMunicipio).
  useEffect(() => {
    // Tarjetas de biblioteca a la vista: con zoom >= ZOOM_TARJETAS_BIBLIOTECA, o la
    // del espacio marcado desde la lista a cualquier zoom.
    const tarjetas = circuito.municipios.flatMap(m => {
      const biblioteca = espacios.find(e => e.id === m.espacioId)
      if (!biblioteca) return []
      if (zoom < ZOOM_TARJETAS_BIBLIOTECA && biblioteca.id !== espacioMarcado) return []
      const { offset } = calcularBanderinPixeles(angulosBase.get(m.divipola) ?? 0)
      const p = map.latLngToContainerPoint([m.lat, m.lng])
      const caja: Recta = [
        p.x + offset[0] - TARJETA_BANDERIN_ANCHO_PX / 2,
        p.y + offset[1] - TARJETA_BANDERIN_ALTO_PX / 2,
        TARJETA_BANDERIN_ANCHO_PX,
        TARJETA_BANDERIN_ALTO_PX,
      ]
      return [caja]
    })
    acomodarEtiquetasMunicipio(
      map,
      circuito,
      direccionEtiquetaNodo,
      puntosRuta,
      puntosFondo,
      tarjetas,
      capasMunicipio.current,
      posicionesPorDefecto.current
    )
  }, [
    map,
    circuito,
    direccionEtiquetaNodo,
    puntosRuta,
    puntosFondo,
    espacios,
    espacioMarcado,
    angulosBase,
    featuresFiltradas,
    vista,
    zoom,
  ])

  // Ruta y tramo elegido siempre por encima de los polígonos (ver rutaRef).
  useEffect(() => {
    rutaRef.current?.bringToFront()
    segmentoRef.current?.bringToFront()
  }, [featuresFiltradas, circuito.id, puntosRuta, segmentoResaltado])

  return (
    <>
      {featuresFiltradas && featuresFiltradas.features.length > 0 && (
        <GeoJSON
          key={circuito.id}
          // `renderer` es una opción válida de Leaflet (Path/GeoJSON la reenvía
          // a cada capa hija en runtime) pero falta en el tipo GeoJSONOptions
          // de @types/leaflet — de ahí el spread tipado en vez de la prop directa.
          {...({ renderer: svgRenderer } as Record<string, unknown>)}
          data={featuresFiltradas as FeatureCollection}
          style={{
            color: colorFamilia,
            weight: 2,
            opacity: 0.6,
            lineCap: 'round',
            lineJoin: 'round',
            fillColor: colorFamilia,
            fillOpacity: 0.07,
          }}
          onEachFeature={(feature, layer) => {
            const divipola = (feature.properties as { divipola?: number } | null)?.divipola
            const municipio = circuito.municipios.find(m => m.divipola === divipola)
            const nombre = municipio?.nombre ?? ''
            if (divipola !== undefined) {
              capasMunicipio.current.set(divipola, layer as L.Polygon)
              posicionesPorDefecto.current.delete(divipola)
            }
            layer.bindTooltip(nombre, {
              permanent: true,
              direction: 'center',
              className: 'mcirc__etiqueta-municipio',
            })
            layer.on('click', () => {
              // Ancla al punto de referencia del municipio (no a los bounds
              // reales del polígono, que en municipios grandes/costeros como
              // Lorica puede forzar un zoom hacia afuera en vez de adentro).
              if (municipio) map.flyTo([municipio.lat, municipio.lng], 13, { duration: 0.8 })
            })
          }}
        />
      )}
      {/* Ruta real del circuito (OSRM) -- color de la familia activa, fina y
          punteada, de un solo tono: es la línea de fondo, no el protagonista.
          El tramo elegido (abajo) es el que se nota. */}
      {mostrarRuta && rutaReal && rutaReal.puntos.length > 1 && (
        <Polyline
          ref={rutaRef}
          positions={rutaReal.puntos}
          pathOptions={{
            color: colorFamilia,
            weight: 2.6,
            opacity: 0.95,
            dashArray: '8 6',
            renderer: svgRenderer,
          }}
          interactive={false}
        />
      )}
      {/* Tramo elegido desde la tabla de la ficha: trazado real (el mismo
          OSRM recortado, no inventado) resaltado en verde y más grueso
          encima de la ruta completa, para que se distinga de un vistazo
          cuál tramo es "el seleccionado"; también punteado, como el resto
          de rutas del mapa. */}
      {segmentoResaltado && segmentoResaltado.length > 1 && (
        <Polyline
          ref={segmentoRef}
          positions={segmentoResaltado}
          pathOptions={{
            color: '#16A34A',
            weight: 5,
            opacity: 0.95,
            dashArray: '4 5',
            renderer: svgRenderer,
          }}
          interactive={false}
        />
      )}
      {circuito.municipios.map(m => {
        const esPrincipal = m.divipola === circuito.nodoPrincipalDivipola
        return (
          <Marker
            key={`nodo-${m.divipola}`}
            position={[m.lat, m.lng]}
            title={`Acercar a ${m.nombre}`}
            icon={esPrincipal ? iconosNodo.principal : iconosNodo.secundario}
            eventHandlers={{
              click: () => {
                // Un segundo click sobre el MISMO nodo ya acercado vuelve a sacar la
                // vista (toggle). "Ya acercado" se mide en el mapa real, no en un
                // estado guardado: así sigue siendo cierto si el usuario alejó con
                // los botones +/- o llegó tocando el polígono.
                const centro = map.getSize().divideBy(2)
                const enfocado =
                  map.getZoom() >= ZOOM_TARJETAS_BIBLIOTECA - 0.5 &&
                  map.latLngToContainerPoint([m.lat, m.lng]).distanceTo(centro) < 80
                if (enfocado) {
                  const { center, zoom } = encuadreCircuito(map, circuito)
                  map.flyTo(center, zoom, { duration: 0.8 })
                } else {
                  map.flyTo([m.lat, m.lng], ZOOM_TARJETAS_BIBLIOTECA, { duration: 0.8 })
                }
              },
            }}
          >
            {/* Pegada al punto (no alejada con colita como las bibliotecas),
                chiquita, y en negativo (fondo azul, texto blanco) respecto
                a la paleta blanca del resto de tarjetas -- sin ícono, solo
                el texto. */}
            {esPrincipal && (
              <Tooltip
                key={direccionEtiquetaNodo}
                permanent
                direction={direccionEtiquetaNodo}
                offset={OFFSET_ETIQUETA_NODO[direccionEtiquetaNodo]}
                className="mcirc__etiqueta-nodo"
              >
                <span className="mcirc__etiqueta-nodo-eyebrow">Nodo principal</span>
                {m.nombre}
              </Tooltip>
            )}
          </Marker>
        )
      })}
      {/* Banderín tipo tarjeta (como el pin+card de iOS Maps al compartir
          ubicación): línea recta desde el municipio hasta una tarjeta con
          ícono, nombre y datos reales de la biblioteca de la ruta -- una
          sola por municipio, la misma que ya muestra la ficha. Todo en
          coordenadas reales: se mueve solo con el zoom/paneo, sin código de
          seguimiento aparte. El espacio marcado desde la lista de la ficha
          se ve aunque el zoom esté lejos -- "marcar" no debe exigir zoom. */}
      {circuito.municipios.map(m => {
        const biblioteca = espacios.find(e => e.id === m.espacioId)
        if (!biblioteca) return null
        const marcado = biblioteca.id === espacioMarcado
        if (zoom < ZOOM_TARJETAS_BIBLIOTECA && !marcado) return null
        const { offset, colaLargoPx, colaAnguloDeg } = calcularBanderinPixeles(
          angulosBase.get(m.divipola) ?? 0
        )
        return (
          // Ancla geográfica real (el propio municipio) pero invisible: lo
          // único que "existe" en el mapa es el punto; el desplazamiento y
          // la colita que lo conecta con la tarjeta son contenido de la
          // tarjeta misma (CSS), no una línea ni un punto de destino aparte.
          <CircleMarker
            // La clase "marcado" y el offset se leen solo al crear el tooltip: la clave
            // cambia con el estado para que se recree y refleje el cambio.
            key={`${biblioteca.id}:${marcado ? 'm' : 'n'}`}
            center={[m.lat, m.lng]}
            radius={1}
            interactive={false}
            pathOptions={{ opacity: 0, fillOpacity: 0 }}
          >
            <Tooltip
              permanent
              direction="center"
              offset={offset}
              className={`mcirc__banderin-biblioteca${marcado ? ' mcirc__banderin-biblioteca--marcado' : ''}`}
            >
              <div className="mcirc__banderin-wrap">
                <span
                  className="mcirc__banderin-cola"
                  style={{ width: `${colaLargoPx}px`, transform: `rotate(${colaAnguloDeg}deg)` }}
                />
                <div className="mcirc__banderin-card">
                  <span className="mcirc__banderin-icono">
                    <IconEspacio tipoLugar={biblioteca.tipo_lugar} />
                  </span>
                  <span className="mcirc__banderin-texto">
                    <strong>
                      {formatearNombreBiblioteca(biblioteca.nombre, [
                        biblioteca.municipio,
                        biblioteca.departamento,
                      ])}
                    </strong>
                    <span className="mcirc__banderin-sub">{subtituloEspacio(biblioteca)}</span>
                  </span>
                </div>
              </div>
            </Tooltip>
          </CircleMarker>
        )
      })}
    </>
  )
})

// ── Icono de biblioteca/librería (banderín del mapa y lista de espacios de
//    la ficha -- el mismo, para que sean consecuentes) ────────────────────
const IconLibro = () => (
  <svg
    viewBox="0 0 24 24"
    width="14"
    height="14"
    fill="none"
    stroke="white"
    strokeWidth="2.3"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" />
    <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" />
  </svg>
)
// Resto de tipo_lugar (centro histórico, sitio arqueológico, escuela de
// música...): un pin genérico, sin inventar un ícono por cada tipo.
const IconLugar = () => (
  <svg
    viewBox="0 0 24 24"
    width="14"
    height="14"
    fill="none"
    stroke="white"
    strokeWidth="2.3"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M12 21s7-6.1 7-11.5A7 7 0 0 0 5 9.5C5 14.9 12 21 12 21Z" />
    <circle cx="12" cy="9.5" r="2.3" />
  </svg>
)
const esBiblioteca = (tipoLugar: string) =>
  tipoLugar.toLowerCase().includes('biblioteca') || tipoLugar.toLowerCase().includes('librería')
const IconEspacio = ({ tipoLugar }: { tipoLugar: string }) =>
  esBiblioteca(tipoLugar) ? <IconLibro /> : <IconLugar />

// ── Iconos SVG para los botones de vista ─────────────────────────
const IconMapa = () => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <polygon points="3 6 9 3 15 6 21 3 21 18 15 21 9 18 3 21" />
    <line x1="9" y1="3" x2="9" y2="18" />
    <line x1="15" y1="6" x2="15" y2="21" />
  </svg>
)
const IconGrafico = () => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <line x1="18" y1="20" x2="18" y2="10" />
    <line x1="12" y1="20" x2="12" y2="4" />
    <line x1="6" y1="20" x2="6" y2="14" />
    <line x1="2" y1="20" x2="22" y2="20" />
  </svg>
)
const IconTabla = () => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <rect x="3" y="3" width="18" height="18" rx="2" />
    <line x1="3" y1="9" x2="21" y2="9" />
    <line x1="3" y1="15" x2="21" y2="15" />
    <line x1="9" y1="9" x2="9" y2="21" />
    <line x1="15" y1="9" x2="15" y2="21" />
  </svg>
)
const IconChevron = () => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <polyline points="6 9 12 15 18 9" />
  </svg>
)

// Sección plegable de la ficha (bibliotecas, ruta) -- cabecera con título +
// contador opcional y chevron, cuerpo que se monta/desmonta al abrir para
// no pagar su costo (listas largas) mientras está cerrada.
function FichaDesplegable({
  titulo,
  abierto,
  onToggle,
  seleccionada = false,
  ayuda,
  children,
}: {
  titulo: string
  abierto: boolean
  onToggle: () => void
  // Cabecera que además es una selección (la región elegida): se pinta del color del tipo.
  seleccionada?: boolean
  ayuda?: string
  children: React.ReactNode
}) {
  return (
    <div
      className={`mcirc__ficha-desplegable${seleccionada ? ' mcirc__ficha-desplegable--seleccionada' : ''}`}
    >
      <button
        type="button"
        className="mcirc__ficha-desplegable-cabecera"
        onClick={onToggle}
        aria-expanded={abierto}
        title={ayuda}
      >
        <span>{titulo}</span>
        <span
          className={`mcirc__ficha-desplegable-chevron${abierto ? ' mcirc__ficha-desplegable-chevron--abierto' : ''}`}
        >
          <IconChevron />
        </span>
      </button>
      {abierto && <div className="mcirc__ficha-desplegable-cuerpo">{children}</div>}
    </div>
  )
}

const IconFlechaChica = ({ hacia }: { hacia: 'izq' | 'der' }) => (
  <svg
    viewBox="0 0 24 24"
    width="13"
    height="13"
    fill="none"
    stroke="currentColor"
    strokeWidth="3"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <polyline points={hacia === 'izq' ? '15 18 9 12 15 6' : '9 18 15 12 9 6'} />
  </svg>
)

// Carrusel de una sola fila para las pestañas de "tipo de circuito": con 6
// familias (y alguna más que se sume después) no caben todas a la vez en el
// panel angosto -- en vez de apilarlas en varias filas (ocupa espacio
// vertical) o recortarlas, se desplazan en horizontal. Los botones </> avanzan
// por bloques; también se puede arrastrar/hacer scroll directamente.
function TipoTabsCarrusel({
  activo,
  onElegir,
}: {
  activo: string | null
  onElegir: (key: string) => void
}) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const [puedeIzq, setPuedeIzq] = useState(false)
  const [puedeDer, setPuedeDer] = useState(false)

  const actualizarLimites = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    setPuedeIzq(el.scrollLeft > 2)
    setPuedeDer(el.scrollLeft + el.clientWidth < el.scrollWidth - 2)
  }, [])

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    actualizarLimites()
    el.addEventListener('scroll', actualizarLimites, { passive: true })
    const ro = new ResizeObserver(actualizarLimites)
    ro.observe(el)
    return () => {
      el.removeEventListener('scroll', actualizarLimites)
      ro.disconnect()
    }
  }, [actualizarLimites])

  const desplazar = (signo: 1 | -1) => {
    scrollRef.current?.scrollBy({ left: signo * scrollRef.current.clientWidth * 0.7, behavior: 'smooth' })
  }

  return (
    <div className="mcirc__tipo-carrusel">
      <button
        type="button"
        className="mcirc__tipo-nav mcirc__tipo-nav--prev"
        onClick={() => desplazar(-1)}
        disabled={!puedeIzq}
        aria-label="Tipos de circuito anteriores"
        tabIndex={puedeIzq ? 0 : -1}
      >
        <IconFlechaChica hacia="izq" />
      </button>
      <div
        className="mcirc__tipo-tabs"
        role="group"
        aria-label="Tipo de circuito"
        ref={scrollRef}
      >
        {Object.entries(CIRCUITO_CONFIG).map(([key, cfg]) => (
          <button
            key={key}
            type="button"
            aria-pressed={activo === key}
            className={`mcirc__tipo-tab${activo === key ? ' mcirc__tipo-tab--active' : ''}`}
            style={{ '--tipo-color': cfg.color } as React.CSSProperties}
            onClick={() => onElegir(key)}
          >
            {cfg.label}
          </button>
        ))}
      </div>
      <button
        type="button"
        className="mcirc__tipo-nav mcirc__tipo-nav--next"
        onClick={() => desplazar(1)}
        disabled={!puedeDer}
        aria-label="Más tipos de circuito"
        tabIndex={puedeDer ? 0 : -1}
      >
        <IconFlechaChica hacia="der" />
      </button>
    </div>
  )
}

function MapController({ dept }: { dept: string }) {
  const map = useMap()

  useEffect(() => {
    if (dept === 'Todos') {
      map.fitBounds(COLOMBIA_BOUNDS, { padding: [10, 10], animate: true, duration: 0.8 })
      return
    }
    const pts = entidades.filter(e => e.departamento === dept)
    if (pts.length === 0) return
    if (pts.length === 1) {
      map.setView([pts[0].lat, pts[0].lng], 10, { animate: true })
      return
    }
    const lats = pts.map(e => e.lat)
    const lngs = pts.map(e => e.lng)
    const bounds = L.latLngBounds(
      [Math.min(...lats), Math.min(...lngs)],
      [Math.max(...lats), Math.max(...lngs)]
    )
    map.fitBounds(bounds, { padding: [55, 55], maxZoom: 10, animate: true, duration: 0.8 })
  }, [dept, map])

  return null
}

// Encuadre "de conjunto" de un circuito -- lo usa el zoom automático al
// activarlo y también el click en un nodo para volver a salir (zoom out) a
// este mismo encuadre, en vez de inventar otro.
//
// Garantía: el zoom es el MÁS GRANDE (a pasos de 1/4) con el que TODOS los
// puntos del circuito caben en la ventana actual con MARGEN_ENCUADRE_PX por
// cada lado -- cabe el ícono del nodo (42px), su etiqueta "NODO PRINCIPAL" y
// los controles de zoom --, sin piso: un circuito alargado (La Guajira,
// Sierra Nevada) se aleja lo que haga falta en vez de dejar puntos fuera.
// Solo hay techo (ZOOM_MAXIMO_ENCUADRE): un circuito chiquito no se acerca
// tanto que se pierda el contexto. Las tarjetas de biblioteca no entran en el
// cálculo: solo aparecen zoomeando más (ver ZOOM_TARJETAS_BIBLIOTECA).
//
// Excepción: si a ese zoom dos íconos quedan casi pegados (los aros blancos se
// funden y parece una sola cadena -- dos municipios vecinos en un mapa chico, como
// Fundación y Aracataca), se acerca un poco más, solo hasta separarlos o hasta
// donde todo siga cabiendo con un margen mínimo (MARGEN_ENCUADRE_MINIMO_PX). Ese
// acercamiento de rescate llega hasta ZOOM_MAXIMO_SEPARACION, más arriba del techo
// normal: hay circuitos (Valle de Tenza, Sugamuxi) cuyos municipios son diminutos y
// vecinos, y a 10,5 los íconos se montan y los nombres no caben en su polígono. Se
// queda por debajo de ZOOM_TARJETAS_BIBLIOTECA para no sacar las tarjetas solo.
const MARGEN_ENCUADRE_PX = 96
const MARGEN_ENCUADRE_MINIMO_PX = 44
const ZOOM_MAXIMO_ENCUADRE = 10.5
const ZOOM_MAXIMO_SEPARACION = 12
const AIRE_MINIMO_ENTRE_ICONOS_PX = 6
const PASO_ZOOM_SEPARACION = 0.125
function encuadreCircuito(
  map: L.Map,
  circuito: CircuitoPropuesto
): { center: L.LatLng; zoom: number } {
  const bounds = L.latLngBounds(circuito.municipios.map(m => [m.lat, m.lng] as [number, number]))
  const zoomActual = map.getZoom()
  const disponible = map.getSize().subtract(L.point(MARGEN_ENCUADRE_PX * 2, MARGEN_ENCUADRE_PX * 2))
  const extension = map
    .project(bounds.getSouthEast(), zoomActual)
    .subtract(map.project(bounds.getNorthWest(), zoomActual))
  const escala = Math.min(
    Math.max(disponible.x, 1) / Math.max(extension.x, 1),
    Math.max(disponible.y, 1) / Math.max(extension.y, 1)
  )
  const zoomAjuste = map.getScaleZoom(escala, zoomActual)
  const zoomBase = Math.min(Math.floor(zoomAjuste * 4) / 4, ZOOM_MAXIMO_ENCUADRE)
  const centro = bounds.getCenter()

  // Íconos del circuito en pantalla si el mapa estuviera a zoom `z`, centrado en `centro`.
  const nodo = circuito.municipios.find(m => m.divipola === circuito.nodoPrincipalDivipola)
  const tam = map.getSize()
  const enPantalla = (z: number) => {
    const c = map.project(centro, z)
    return circuito.municipios.map(m => ({
      esNodo: m.divipola === circuito.nodoPrincipalDivipola,
      p: map.project([m.lat, m.lng], z).subtract(c).add(tam.divideBy(2)),
    }))
  }
  const radio = (esNodo: boolean) => (esNodo ? ICONO_NODO_RADIO_PX : ICONO_SECUNDARIO_LADO_PX / 2)
  // Aire que queda entre los dos íconos más cercanos (negativo = demasiado pegados).
  const holgura = (z: number) => {
    const ps = enPantalla(z)
    let minimo = Infinity
    for (let i = 0; i < ps.length; i++) {
      for (let j = i + 1; j < ps.length; j++) {
        const aire =
          ps[i].p.distanceTo(ps[j].p) -
          radio(ps[i].esNodo) -
          radio(ps[j].esNodo) -
          AIRE_MINIMO_ENTRE_ICONOS_PX
        minimo = Math.min(minimo, aire)
      }
    }
    return minimo
  }
  // ¿Todos los íconos, y la etiqueta del nodo, siguen a la vista con el margen mínimo?
  const cabe = (z: number) => {
    const ps = enPantalla(z)
    const m = MARGEN_ENCUADRE_MINIMO_PX
    const marco: Recta = [m, m, tam.x - 2 * m, tam.y - 2 * m]
    if (
      !ps.every(({ esNodo, p }) =>
        dentroDeRecta(
          [p.x - radio(esNodo), p.y - radio(esNodo), 2 * radio(esNodo), 2 * radio(esNodo)],
          marco
        )
      )
    ) {
      return false
    }
    const pn = ps.find(x => x.esNodo)
    if (!pn || !nodo) return true
    const vista: Recta = [8, 8, tam.x - 16, tam.y - 16]
    const direccion = elegirDireccionEtiquetaNodo(
      nodo.nombre,
      pn.p,
      ps.filter(x => !x.esNodo).map(x => x.p),
      { vista, obstaculos: [CONTROLES_MAPA_APROX], ruta: null }
    )
    const etiqueta = rectasEtiquetaNodo(pn.p.x, pn.p.y, nodo.nombre)[direccion]
    return dentroDeRecta(etiqueta, vista) && !rectaChocaRecta(etiqueta, CONTROLES_MAPA_APROX)
  }

  let zoom = zoomBase
  if (holgura(zoomBase) < 0) {
    for (
      let z = zoomBase + PASO_ZOOM_SEPARACION;
      z <= ZOOM_MAXIMO_SEPARACION + 1e-9;
      z += PASO_ZOOM_SEPARACION
    ) {
      if (!cabe(z)) break
      zoom = z
      if (holgura(z) >= 0) break
    }
  }
  return { center: centro, zoom }
}

// ── Región seleccionada: la región marcada y únicamente sus rutas ────────────────
// Al elegir una región (p. ej. Caribe) el mapa se acerca a ella, marca sus
// departamentos y deja SOLO las rutas de sus circuitos: sin los puntitos ni las rutas
// de fondo del mapa completo. Cada ruta lleva el nombre de su circuito y, al tocarla,
// abre ese circuito. Sin región elegida se ve el mapa completo.
const MARGEN_REGION_PX = 24
const ZOOM_MAXIMO_REGION = 8
function encuadreRegion(map: L.Map, bounds: L.LatLngBounds): { center: L.LatLng; zoom: number } {
  const zoomActual = map.getZoom()
  const disponible = map.getSize().subtract(L.point(MARGEN_REGION_PX * 2, MARGEN_REGION_PX * 2))
  const extension = map
    .project(bounds.getSouthEast(), zoomActual)
    .subtract(map.project(bounds.getNorthWest(), zoomActual))
  const escala = Math.min(
    Math.max(disponible.x, 1) / Math.max(extension.x, 1),
    Math.max(disponible.y, 1) / Math.max(extension.y, 1)
  )
  const zoom = Math.min(
    Math.floor(map.getScaleZoom(escala, zoomActual) * 4) / 4,
    ZOOM_MAXIMO_REGION
  )
  return { center: bounds.getCenter(), zoom }
}

// Punto de la ruta que está a esa fracción de su recorrido (0.5 = la mitad), sobre la
// propia línea.
function puntoEnRuta(puntos: [number, number][], fraccion: number): [number, number] {
  const k = Math.cos((puntos[0][0] * Math.PI) / 180)
  const largo = (a: [number, number], b: [number, number]) =>
    Math.hypot(b[0] - a[0], (b[1] - a[1]) * k)
  let total = 0
  for (let i = 1; i < puntos.length; i++) total += largo(puntos[i - 1], puntos[i])
  let recorrido = 0
  for (let i = 1; i < puntos.length; i++) {
    const tramo = largo(puntos[i - 1], puntos[i])
    if (tramo > 0 && recorrido + tramo >= total * fraccion) {
      const t = (total * fraccion - recorrido) / tramo
      return [
        puntos[i - 1][0] + (puntos[i][0] - puntos[i - 1][0]) * t,
        puntos[i - 1][1] + (puntos[i][1] - puntos[i - 1][1]) * t,
      ]
    }
    recorrido += tramo
  }
  return puntos[puntos.length - 1]
}

// Leaflet no convierte Enter/Espacio sobre un marcador en 'click': quien navega con el
// teclado llegaba a él y no pasaba nada.
const alPulsarEnterOEspacio = (accion: () => void) => (e: L.LeafletKeyboardEvent) => {
  if (e.originalEvent.key === 'Enter' || e.originalEvent.key === ' ') {
    e.originalEvent.preventDefault()
    accion()
  }
}

// Nombre de cada ruta en el mapa de la región: el nombre del circuito en una etiqueta
// unida a la línea. Se prueban varios puntos de la ruta, los cuatro lados y tres
// distancias (las lejanas llevan una línea guía hasta la ruta); gana la posición que no
// tape otra etiqueta, un control del mapa ni otras rutas, y lo más pegada a su línea.
type LadoEtiquetaRuta = 'right' | 'left' | 'top' | 'bottom'
type PosicionEtiquetaRuta = { ancla: number; lado: LadoEtiquetaRuta; aire: number }
const LADOS_ETIQUETA_RUTA: LadoEtiquetaRuta[] = ['right', 'left', 'top', 'bottom']
// Fracción del recorrido donde puede nacer la etiqueta (0.5 = el medio de la ruta).
const FRACCIONES_ANCLA_RUTA = [0.5, 0.3, 0.7]
// Distancia (px) de la etiqueta a su punto de la ruta; más de la primera lleva línea guía.
const AIRES_ETIQUETA_RUTA_PX = [8, 34, 64]
const MARGEN_ENTRE_ETIQUETAS_RUTA_PX = 6
// El nombre del circuito ("Circuito de Lecturas del Bajo Sinú") es largo: se parte en
// dos líneas por la palabra más cercana a la mitad.
function partirNombreRuta(nombre: string): string[] {
  if (nombre.length <= 24) return [nombre]
  const palabras = nombre.split(' ')
  let mejor = 1
  let diferencia = Infinity
  for (let i = 1; i < palabras.length; i++) {
    const d = Math.abs(palabras.slice(0, i).join(' ').length - palabras.slice(i).join(' ').length)
    if (d < diferencia) {
      diferencia = d
      mejor = i
    }
  }
  return [palabras.slice(0, mejor).join(' '), palabras.slice(mejor).join(' ')]
}
// Medidas aproximadas (letra de 11 px en negrita + relleno): solo deciden de qué lado
// cabe la etiqueta; las reales las da el texto.
const anchoEtiquetaRuta = (lineas: string[]) =>
  Math.ceil(Math.max(...lineas.map(l => l.length)) * 6.3) + 24
const altoEtiquetaRuta = (lineas: string[]) => lineas.length * 13 + 11
function rectaEtiquetaRuta(
  p: Punto,
  ancho: number,
  alto: number,
  lado: LadoEtiquetaRuta,
  aire: number
): Recta {
  if (lado === 'right') return [p.x + aire, p.y - alto / 2, ancho, alto]
  if (lado === 'left') return [p.x - aire - ancho, p.y - alto / 2, ancho, alto]
  if (lado === 'top') return [p.x - ancho / 2, p.y - aire - alto, ancho, alto]
  return [p.x - ancho / 2, p.y + aire, ancho, alto]
}
type EntornoEtiquetasRuta = { vista: Recta; obstaculos: Recta[]; rutas: Punto[][] }
function elegirPosicionesEtiquetasRuta(
  // `anclas`: los puntos de la ruta (en pantalla) donde puede nacer la etiqueta
  etiquetas: { lineas: string[]; anclas: Punto[] }[],
  entorno: EntornoEtiquetasRuta
): (PosicionEtiquetaRuta | null)[] {
  const anchos = etiquetas.map(e => anchoEtiquetaRuta(e.lineas))
  const altos = etiquetas.map(e => altoEtiquetaRuta(e.lineas))
  const candidatas: PosicionEtiquetaRuta[] = []
  for (let a = 0; a < FRACCIONES_ANCLA_RUTA.length; a++) {
    for (const aire of AIRES_ETIQUETA_RUTA_PX) {
      for (const lado of LADOS_ETIQUETA_RUTA) candidatas.push({ ancla: a, lado, aire })
    }
  }
  const posiciones = etiquetas.map(() => candidatas[0])
  const recta = (i: number, p: PosicionEtiquetaRuta) =>
    rectaEtiquetaRuta(etiquetas[i].anclas[p.ancla], anchos[i], altos[i], p.lado, p.aire)
  // Costo de una posición: encima de otra etiqueta es lo peor; salirse de la vista o
  // caer bajo un control, casi igual; cada tramo de ruta que la cruza suma poco; estar
  // lejos de la línea o lejos del medio de la ruta cuesta un poco (preferir lo pegado).
  const costo = (i: number, p: PosicionEtiquetaRuta) => {
    const rc = recta(i, p)
    let c =
      AIRES_ETIQUETA_RUTA_PX.indexOf(p.aire) * 8 + p.ancla * 2 + LADOS_ETIQUETA_RUTA.indexOf(p.lado)
    if (!dentroDeRecta(rc, entorno.vista)) c += 500
    if (entorno.obstaculos.some(o => rectaChocaRecta(rc, o))) c += 500
    for (let j = 0; j < etiquetas.length; j++) {
      if (j !== i && rectaChocaRecta(rc, recta(j, posiciones[j]), MARGEN_ENTRE_ETIQUETAS_RUTA_PX)) {
        c += 1000
      }
    }
    for (const ruta of entorno.rutas) {
      for (let k = 1; k < ruta.length; k++) {
        if (segmentoToca(ruta[k - 1], ruta[k], rc)) c += 5
      }
    }
    return c
  }
  // Varias pasadas: cada etiqueta se reubica sabiendo dónde quedaron las demás.
  for (let pasada = 0; pasada < 3; pasada++) {
    let cambio = false
    for (let i = 0; i < etiquetas.length; i++) {
      let mejor = posiciones[i]
      let costoMejor = costo(i, mejor)
      for (const p of candidatas) {
        const c = costo(i, p)
        if (c < costoMejor) {
          mejor = p
          costoMejor = c
        }
      }
      if (mejor !== posiciones[i]) {
        posiciones[i] = mejor
        cambio = true
      }
    }
    if (!cambio) break
  }
  // Una etiqueta que ni así cabe (mapa muy angosto, rutas amontonadas) se omite en vez de
  // dejarla cortada por el borde o encima de otra: su ruta sigue ahí, con su nombre al
  // pasar el mouse, y el circuito está en la lista.
  const colocadas: Recta[] = []
  return posiciones.map((p, i) => {
    const rc = recta(i, p)
    const cabe =
      dentroDeRecta(rc, entorno.vista) &&
      !entorno.obstaculos.some(o => rectaChocaRecta(rc, o)) &&
      !colocadas.some(otra => rectaChocaRecta(rc, otra, MARGEN_ENTRE_ETIQUETAS_RUTA_PX))
    if (!cabe) return null
    colocadas.push(rc)
    return p
  })
}
// La etiqueta es un <span> posicionado por CSS respecto del punto de anclaje (ícono sin
// tamaño): así no hace falta medir su ancho para pegarla a la línea.
const iconosEtiquetaRuta = new Map<string, L.DivIcon>()
function iconoEtiquetaRuta(lineas: string[], lado: LadoEtiquetaRuta, aire: number): L.DivIcon {
  const clave = `${lado}|${aire}|${lineas.join('|')}`
  let icono = iconosEtiquetaRuta.get(clave)
  if (!icono) {
    const lejos = aire > AIRES_ETIQUETA_RUTA_PX[0] ? ' mcirc__etiqueta-ruta--lejos' : ''
    icono = L.divIcon({
      html: `<span class="mcirc__etiqueta-ruta mcirc__etiqueta-ruta--${lado}${lejos}" style="--aire:${aire}px">${lineas.map(escaparHtml).join('<br>')}</span>`,
      className: 'mcirc__etiqueta-ruta-ancla',
      iconSize: [0, 0],
      iconAnchor: [0, 0],
    })
    iconosEtiquetaRuta.set(clave, icono)
  }
  return icono
}

// Departamentos de la región elegida: sombreado suave y contorno, como los municipios
// de un circuito abierto. Todos los circuitos de una región comparten el tipo activo
// (circuitosPropuestosFiltrados ya filtra por tipoCircuitoActivo antes de agrupar por
// región), así que un solo color de familia alcanza para toda la capa.
function estiloRegionMarcada(color: string): L.PathOptions {
  return {
    color,
    weight: 2,
    opacity: 0.7,
    lineJoin: 'round',
    fillColor: color,
    fillOpacity: 0.1,
  }
}

const RegionLayer = memo(function RegionLayer({
  circuitos,
  rutas,
  departamentos,
  color,
  onElegirCircuito,
}: {
  circuitos: CircuitoPropuesto[]
  // Ruta real (por id de circuito) de cada circuito de la región que la tenga
  rutas: Map<string, RutaLinea>
  // Departamentos de la región (polígonos), o null si aún no cargan
  departamentos: FeatureCollection | null
  // Color de la familia de circuito activa (Patrimonio/Libro/Sonoro/...): tiñe
  // el sombreado de departamentos y las rutas de esta vista.
  color: string
  onElegirCircuito: (c: CircuitoPropuesto) => void
}) {
  const map = useMap()
  // Circuito cuya ruta se resalta (el mouse está sobre su línea o su etiqueta).
  const [resaltado, setResaltado] = useState<string | null>(null)
  // Sube en cada fin de movimiento (zoom, vuelo o paneo): el lado de cada etiqueta
  // depende de la vista.
  const [vista, setVista] = useState(0)
  useEffect(() => {
    const alTerminar = () => setVista(v => v + 1)
    map.on('moveend', alTerminar)
    return () => {
      map.off('moveend', alTerminar)
    }
  }, [map])

  const conRuta = useMemo(
    () =>
      circuitos.flatMap(circuito => {
        const ruta = rutas.get(circuito.id)
        if (!ruta || ruta.puntos.length < 2) return []
        return [
          {
            circuito,
            ruta,
            lineas: partirNombreRuta(circuito.nombre),
            anclas: FRACCIONES_ANCLA_RUTA.map(f => puntoEnRuta(ruta.puntos, f)),
            totales: totalesDeRuta(ruta),
          },
        ]
      }),
    [circuitos, rutas]
  )
  const posiciones = useMemo(() => {
    const enPantalla = (p: [number, number]) => map.latLngToContainerPoint(p)
    const tam = map.getSize()
    return elegirPosicionesEtiquetasRuta(
      conRuta.map(x => ({ lineas: x.lineas, anclas: x.anclas.map(enPantalla) })),
      {
        vista: [4, 4, tam.x - 8, tam.y - 8],
        obstaculos: [CONTROLES_MAPA_APROX],
        rutas: conRuta.map(x => x.ruta.puntos.map(enPantalla)),
      }
    )
    // `vista` no se usa dentro pero invalida el cálculo: la posición en pantalla de
    // todo lo anterior cambia con ella.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, conRuta, vista])

  const estiloDept = useMemo(() => estiloRegionMarcada(color), [color])
  return (
    <>
      {departamentos && departamentos.features.length > 0 && (
        <GeoJSON data={departamentos} interactive={false} style={estiloDept} />
      )}
      {conRuta.map(({ circuito, ruta, totales }) => (
        <Fragment key={circuito.id}>
          {/* La línea que se ve: punteada, como el resto de rutas del mapa. */}
          <Polyline
            positions={ruta.puntos}
            pathOptions={{
              color,
              weight: resaltado === circuito.id ? 4 : 2.6,
              opacity: resaltado === circuito.id ? 1 : 0.85,
              dashArray: '8 6',
              lineCap: 'round',
              lineJoin: 'round',
            }}
            interactive={false}
          />
          {/* Zona sensible, invisible y más ancha: una línea de 2-3 px es difícil de tocar. */}
          <Polyline
            positions={ruta.puntos}
            pathOptions={{ color, weight: 16, opacity: 0 }}
            eventHandlers={{
              mouseover: () => setResaltado(circuito.id),
              mouseout: () => setResaltado(null),
              click: () => onElegirCircuito(circuito),
            }}
          >
            <Tooltip sticky>
              <strong>{circuito.nombre}</strong>
              <br />
              {circuito.recorridoTexto}
              {totales && (
                <>
                  <br />
                  {totales.km} km · {totales.min} min en carro
                </>
              )}
              <br />
              <em>Toca para ver el circuito</em>
            </Tooltip>
          </Polyline>
        </Fragment>
      ))}
      {conRuta.map(({ circuito, lineas, anclas }, i) => {
        const posicion = posiciones[i]
        if (!posicion) return null
        const abrir = () => onElegirCircuito(circuito)
        return (
          <Marker
            key={`etiqueta-${circuito.id}`}
            position={anclas[posicion.ancla]}
            icon={iconoEtiquetaRuta(lineas, posicion.lado, posicion.aire)}
            title={`Ver ${circuito.nombre}`}
            eventHandlers={{
              click: abrir,
              keypress: alPulsarEnterOEspacio(abrir),
              mouseover: () => setResaltado(circuito.id),
              mouseout: () => setResaltado(null),
            }}
          />
        )
      })}
    </>
  )
})

function CircuitoZoomController({
  circuito,
  region,
}: {
  circuito: CircuitoPropuesto | null
  // Encuadre de la región elegida, cuando no hay un circuito específico abierto.
  region: L.LatLngBounds | null
}) {
  const map = useMap()

  useEffect(() => {
    if (circuito) {
      const { center, zoom } = encuadreCircuito(map, circuito)
      map.flyTo(center, zoom, { duration: 1 })
    } else if (region) {
      const { center, zoom } = encuadreRegion(map, region)
      map.flyTo(center, zoom, { duration: 1 })
    } else {
      map.flyToBounds(COLOMBIA_BOUNDS, { padding: [10, 10], duration: 0.8 })
    }
  }, [circuito, region, map])

  return null
}

function PanController({ enabled }: { enabled: boolean }) {
  const map = useMap()
  useEffect(() => {
    if (enabled) map.dragging.enable()
    else map.dragging.disable()
  }, [enabled, map])
  return null
}

const PAN_SVG = `<svg viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='1.8' stroke-linecap='round' stroke-linejoin='round'><path d='M7 11.5V7a2 2 0 0 1 4 0m0 0v4m0-4a2 2 0 0 1 4 0v1m0 0a2 2 0 0 1 4 0v5a7 7 0 0 1-7 7h-1a7 7 0 0 1-5.35-2.5L4 17.5a2 2 0 0 1 3-2.5'/></svg>`

function PanButton({ panMode, onToggle }: { panMode: boolean; onToggle: () => void }) {
  const map = useMap()
  const btnRef = useRef<HTMLButtonElement | null>(null)
  const onToggleRef = useRef(onToggle)
  useEffect(() => {
    onToggleRef.current = onToggle
  }, [onToggle])

  useEffect(() => {
    const control = (L as unknown as { control: (o: object) => L.Control }).control({
      position: 'topleft',
    })
    control.onAdd = (): HTMLElement => {
      const wrap = L.DomUtil.create('div')
      const btn = L.DomUtil.create('button', 'mcirc__pan-ctrl-btn', wrap) as HTMLButtonElement
      btn.type = 'button'
      btn.title = 'Activar movimiento libre'
      btn.innerHTML = PAN_SVG
      btnRef.current = btn
      L.DomEvent.on(btn, 'click', e => {
        L.DomEvent.stopPropagation(e)
        onToggleRef.current()
      })
      return wrap
    }
    control.addTo(map)
    return () => {
      control.remove()
    }
  }, [map])

  useEffect(() => {
    if (!btnRef.current) return
    btnRef.current.classList.toggle('mcirc__pan-ctrl-btn--active', panMode)
    btnRef.current.title = panMode ? 'Desactivar movimiento' : 'Activar movimiento libre'
  }, [panMode])

  return null
}

function seedFromId(id: string): number {
  let h = 0
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0
  return h
}

function radioForEntity(e: EntidadCultural): number {
  const seed = seedFromId(e.id)
  const ranges: Record<TipoEntidad, [number, number]> = {
    nodo: [10, 14],
    infraestructura: [2, 5],
    evento: [3, 6],
    espacio_comunitario: [2, 4],
  }
  const [min, max] = ranges[e.tipo]
  return min + (seed % (max - min + 1))
}

function createNodoIcon(e: EntidadCultural): L.DivIcon {
  const seed = seedFromId(e.id)
  const sz = 10 + (seed % 7)
  return L.divIcon({
    html: `<svg viewBox="0 0 16 16" width="${sz}" height="${sz}" xmlns="http://www.w3.org/2000/svg"><polygon points="8,0.5 15.5,8 8,15.5 0.5,8" fill="#7C3AED" stroke="white" stroke-width="1.5"/></svg>`,
    className: 'mcirc__nodo-icon',
    iconSize: [sz, sz],
    iconAnchor: [sz / 2, sz / 2],
    tooltipAnchor: [0, -sz / 2],
  })
}

export default function MapaCirculacion() {
  // Ya no hay UI para cambiarla (las pestañas de capa se quitaron, ver
  // más abajo) -- queda fija en 'general' para los usos que aún dependen
  // de ella (entidadesFiltradas, vista gráfico/tabla, "Vista" del sidebar).
  const [capa] = useState<CapaActiva>('general')
  const [vista, setVista] = useState<VistaActiva>('mapa')
  const [dept, setDept] = useState('Todos')
  // Ya no hay checkbox para esto en el sidebar (se quitó la tarjeta de
  // Capas) -- el mapa general (!mostrarCircuitos) no se usa, pero sigue
  // valiendo true por si ese modo vuelve a activarse.
  const [rutasOn] = useState(true)
  const [sel, setSel] = useState<EntidadCultural | null>(null)
  const [geoData, setGeoData] = useState<FeatureCollection | null>(null)
  const [panMode, setPanMode] = useState(false)
  // Categoría de circuito activa (Patrimonio/Libro/Sonoro) -- nivel más alto
  // que el circuito propuesto específico: filtra la lista de propuestos y
  // los puntos/rutas genéricos pintados en el mapa.
  const [tipoCircuitoActivo, setTipoCircuitoActivo] = useState<string | null>('Circuito Libro')
  // Antes conmutable desde la UI -- ahora el modo permanente: esto es lo
  // que se está construyendo (circuitos reales con sus rutas).
  const mostrarCircuitos = true
  const mostrarRutas = true
  const [circuitos, setCircuitos] = useState<EspacioCircuito[]>([])
  const [rutasLineas, setRutasLineas] = useState<RutaLinea[]>([])
  const [circuitoSeleccionado, setCircuitoSeleccionado] = useState<string | null>(
    CIRCUITOS_PROPUESTOS[0]?.id ?? null
  )
  // Región elegida en "Circuitos propuestos" (una a la vez). Con una región elegida el
  // mapa muestra la región marcada y solo sus rutas; sin ninguna, el mapa completo.
  // Abre con la región del circuito activo.
  const [regionSeleccionada, setRegionSeleccionada] = useState<string | null>(
    CIRCUITOS_PROPUESTOS[0]?.region ?? null
  )
  // Antes era un toggle manual ("Resaltar ruta en el mapa") -- no aportaba,
  // la ruta ahora se ve siempre que existe, igual que el circuito sombreado.
  const mostrarRutaCircuito = true
  // Qué tramo (Lorica→San Pelayo, etc.) está resaltado en el mapa -- índice
  // dentro de rutaCircuitoActivo.tramos, elegido desde la fila de la tabla.
  const [tramoSeleccionado, setTramoSeleccionado] = useState<number | null>(null)
  // Espacio elegido desde la lista "Espacios ya cargados" de la ficha -- solo
  // lo marca en el mapa (muestra su tarjeta aunque el zoom esté lejos), sin
  // mover la cámara: eso ya lo hace el click sobre el nodo.
  const [espacioMarcado, setEspacioMarcado] = useState<string | null>(null)
  // Secciones plegables de la ficha -- cerradas por defecto al elegir un
  // circuito; el usuario las abre si quiere ver el detalle.
  const [infoAbierta, setInfoAbierta] = useState(false)
  const [puntosAbiertos, setPuntosAbiertos] = useState(false)
  const [rutaAbierta, setRutaAbierta] = useState(false)
  const [municipiosCircuitos, setMunicipiosCircuitos] = useState<FeatureCollection | null>(null)
  // Algún archivo de datos del mapa (espacios, rutas, polígonos) no se pudo cargar.
  const [errorDatos, setErrorDatos] = useState(false)

  const deptsSinDatos = useMemo(() => new Set(entidades.map(e => e.departamento)), [])

  useEffect(() => {
    fetch(
      'https://gist.githubusercontent.com/john-guerra/43c7656821069d00dcbc/raw/' +
        'be6a6e239cd5b5b803c6e7c2ec405b793a9064dd/colombia.geo.json'
    )
      .then(r => r.json())
      .then(data => setGeoData(data))
      .catch(() => {})
  }, [])

  useEffect(() => {
    fetch('/data/circuitos.geojson')
      .then(r => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        return r.json() as Promise<FeatureCollection>
      })
      .then(fc => {
        const rows = fc.features
          .filter(f => f.geometry?.type === 'Point')
          .map(f => {
            const [lng, lat] = (f.geometry as Point).coordinates
            return { ...(f.properties as object), lat, lng } as EspacioCircuito
          })
        setCircuitos(rows)
        if (import.meta.env.DEV) {
          try {
            const problemas = verificarAnclas(rows)
            if (problemas.length)
              console.warn('Circuitos propuestos: anclas desactualizadas', problemas)
          } catch (error) {
            console.error('Circuitos propuestos: no se pudieron verificar las anclas', error)
          }
        }
      })
      .catch(() => setErrorDatos(true))
  }, [])

  useEffect(() => {
    fetch('/data/rutas_lineas.geojson')
      .then(r => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        return r.json() as Promise<FeatureCollection>
      })
      .then(fc => {
        const rutas = fc.features
          .filter(
            f =>
              f.geometry?.type === 'LineString' &&
              CIRCUITO_CONFIG[(f.properties as { circuito?: string })?.circuito ?? '']
          )
          .map(f => {
            const props = f.properties as Omit<RutaLinea, 'puntos'>
            const coords = (f.geometry as LineString).coordinates
            return { ...props, puntos: coords.map(([lng, lat]) => [lat, lng] as [number, number]) }
          })
        setRutasLineas(rutas)
      })
      .catch(() => setErrorDatos(true))
  }, [])

  useEffect(() => {
    fetch('/data/municipios_circuitos.geojson')
      .then(r => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        return r.json() as Promise<FeatureCollection>
      })
      .then(fc => setMunicipiosCircuitos(fc))
      .catch(() => setErrorDatos(true))
  }, [])

  const circuitosPropuestosFiltrados = useMemo(
    () =>
      tipoCircuitoActivo
        ? CIRCUITOS_PROPUESTOS.filter(c => c.tipoCircuito === tipoCircuitoActivo)
        : CIRCUITOS_PROPUESTOS,
    [tipoCircuitoActivo]
  )
  // Jerarquía región -> circuitos: una región (p. ej. Caribe) agrupa varios
  // circuitos propuestos -- se selecciona la región primero y se despliegan
  // sus circuitos, en vez de una lista plana de todos a la vez.
  const regionesPropuestas = useMemo(() => {
    const porRegion = new Map<string, CircuitoPropuesto[]>()
    circuitosPropuestosFiltrados.forEach(c => {
      const lista = porRegion.get(c.region) ?? []
      lista.push(c)
      porRegion.set(c.region, lista)
    })
    return [...porRegion.entries()]
  }, [circuitosPropuestosFiltrados])
  // La región elegida solo cuenta si tiene circuitos del tipo activo (si no, se ve el
  // mapa completo); al volver a un tipo que sí la tiene, reaparece elegida.
  const regionActiva = useMemo(
    () =>
      regionesPropuestas.some(([region]) => region === regionSeleccionada)
        ? regionSeleccionada
        : null,
    [regionesPropuestas, regionSeleccionada]
  )
  const circuitosRegion = useMemo(
    () => regionesPropuestas.find(([region]) => region === regionActiva)?.[1] ?? null,
    [regionesPropuestas, regionActiva]
  )
  // Si la región o la categoría activa (tipoCircuitoActivo) no coinciden con el circuito
  // específico seleccionado, se trata como si no hubiera nada activo --
  // evita mostrar la ficha/ruta de un circuito que el filtro de arriba
  // acaba de excluir, sin tener que limpiar circuitoSeleccionado a mano.
  const circuitoActivo = useMemo(() => {
    const encontrado = CIRCUITOS_PROPUESTOS.find(c => c.id === circuitoSeleccionado) ?? null
    if (!encontrado || encontrado.region !== regionActiva) return null
    if (tipoCircuitoActivo && encontrado.tipoCircuito !== tipoCircuitoActivo) return null
    return encontrado
  }, [circuitoSeleccionado, regionActiva, tipoCircuitoActivo])
  // Región elegida y ningún circuito abierto: el mapa muestra la región con sus rutas.
  const vistaRegion = regionActiva !== null && circuitoActivo === null
  // Ajustado durante el render (no en un useEffect) por la misma razón que
  // el reset de página en Ecosistema.tsx: evita el re-render en cascada.
  const [circuitoActivoIdPrevio, setCircuitoActivoIdPrevio] = useState(circuitoActivo?.id ?? null)
  if ((circuitoActivo?.id ?? null) !== circuitoActivoIdPrevio) {
    setCircuitoActivoIdPrevio(circuitoActivo?.id ?? null)
    setEspacioMarcado(null)
    setTramoSeleccionado(null)
    setInfoAbierta(false)
    setPuntosAbiertos(false)
    setRutaAbierta(false)
  }
  // Elegir una región: la marca en el mapa con sus rutas (y cierra el circuito que
  // hubiera abierto); volver a tocarla la quita y deja el mapa completo.
  const elegirRegion = (region: string) => {
    setRegionSeleccionada(regionActiva === region ? null : region)
    setCircuitoSeleccionado(null)
  }
  // Elegir un circuito (desde la lista o tocando su ruta en el mapa de la región); tocar
  // el que ya está abierto lo cierra y vuelve a la región.
  const elegirCircuito = useCallback((c: CircuitoPropuesto) => {
    setRegionSeleccionada(c.region)
    setCircuitoSeleccionado(sel => (sel === c.id ? null : c.id))
  }, [])
  const circuitosFiltradosPorTipo = useMemo(
    () =>
      tipoCircuitoActivo ? circuitos.filter(c => c.circuito === tipoCircuitoActivo) : circuitos,
    [circuitos, tipoCircuitoActivo]
  )
  const puntosFondo = useMemo(
    () => circuitosFiltradosPorTipo.map(c => [c.lat, c.lng] as [number, number]),
    [circuitosFiltradosPorTipo]
  )
  // Rutas de fondo (punteadas, de los demás circuitos): sin la del circuito
  // activo -- esa se dibuja aparte, sólida y encima, y su copia punteada de
  // fondo solo sumaría una segunda línea al lado.
  const rutasLineasFiltradas = useMemo(() => {
    const delTipo = tipoCircuitoActivo
      ? rutasLineas.filter(r => r.circuito === tipoCircuitoActivo)
      : rutasLineas
    return circuitoActivo
      ? delTipo.filter(
          r =>
            !(
              r.circuito === circuitoActivo.tipoCircuito && r.ruta === circuitoActivo.recorridoTexto
            )
        )
      : delTipo
  }, [rutasLineas, tipoCircuitoActivo, circuitoActivo])
  // Tema del panel izquierdo: toma el color del TIPO de circuito activo
  // (Patrimonio/Libro/Sonoro), no un azul fijo -- responde a la categoría
  // elegida aunque todavía no haya un circuito propuesto específico activo.
  const tipoParaTema = circuitoActivo?.tipoCircuito ?? tipoCircuitoActivo
  const temaCircuitoActivo = mostrarCircuitos && tipoParaTema ? CIRCUITO_CONFIG[tipoParaTema] : null
  // En .mcirc__body (no solo en el sidebar) para que tanto el panel
  // izquierdo como la ficha del panel derecho hereden el mismo acento --
  // deben ser consecuentes entre sí.
  const estiloTemaCircuito = temaCircuitoActivo
    ? ({ '--circuito-color': temaCircuitoActivo.color } as React.CSSProperties)
    : undefined
  // Ruta real (OSRM) que corresponde al circuito propuesto activo, si existe
  // en el dataset de rutas -- trae distancia/duración/tramos reales en vez
  // del texto plano de recorridoTexto.
  const rutaCircuitoActivo = useMemo(
    () =>
      circuitoActivo
        ? (rutasLineas.find(
            r =>
              r.circuito === circuitoActivo.tipoCircuito && r.ruta === circuitoActivo.recorridoTexto
          ) ?? null)
        : null,
    [circuitoActivo, rutasLineas]
  )
  // Total que se muestra en la ficha: la suma de los tramos tal como se ven listados
  // abajo, para que las cuentas cuadren a simple vista (ver totalesDeRuta).
  const totalesRutaActiva = useMemo(() => totalesDeRuta(rutaCircuitoActivo), [rutaCircuitoActivo])
  // Rutas reales de los circuitos de la región elegida (por id de circuito) y los
  // departamentos que la componen: es lo único que se dibuja en la vista de región.
  const rutasDeRegion = useMemo(() => {
    const porCircuito = new Map<string, RutaLinea>()
    for (const c of circuitosRegion ?? []) {
      const ruta = rutasLineas.find(
        r => r.circuito === c.tipoCircuito && r.ruta === c.recorridoTexto
      )
      if (ruta) porCircuito.set(c.id, ruta)
    }
    return porCircuito
  }, [circuitosRegion, rutasLineas])
  const limitesRegion = useMemo(() => {
    if (!regionActiva || !circuitosRegion) return null
    const fijos = LIMITES_REGION[regionActiva]
    if (fijos) return L.latLngBounds(fijos)
    return L.latLngBounds(
      circuitosRegion.flatMap(c => c.municipios.map(m => [m.lat, m.lng] as [number, number]))
    ).pad(0.2)
  }, [regionActiva, circuitosRegion])
  const departamentosRegion = useMemo((): FeatureCollection | null => {
    if (!geoData || !regionActiva) return null
    const codigos = new Set(DEPARTAMENTOS_REGION[regionActiva] ?? [])
    return {
      ...geoData,
      features: geoData.features.filter(f =>
        codigos.has(String((f.properties as { DPTO?: string } | null)?.DPTO ?? ''))
      ),
    }
  }, [geoData, regionActiva])
  // Recorta de la ruta real completa solo el tramo elegido en la tabla --
  // mismo trazado real (OSRM), solo que acotado a ese tramo. Las rutas
  // regeneradas traen los índices exactos del tramo (i0..i1); las que no,
  // caen al método anterior: punto más cercano a cada parada.
  const segmentoTramoSeleccionado = useMemo((): [number, number][] | null => {
    if (tramoSeleccionado === null || !rutaCircuitoActivo || !circuitoActivo) return null
    const tramo = rutaCircuitoActivo.tramos?.[tramoSeleccionado]
    if (!tramo) return null
    const puntos = rutaCircuitoActivo.puntos
    if (tramo.i0 !== undefined && tramo.i1 !== undefined) {
      return puntos.slice(tramo.i0, tramo.i1 + 1)
    }
    const origen = circuitoActivo.municipios.find(m => m.nombre === tramo.origen)
    const destino = circuitoActivo.municipios.find(m => m.nombre === tramo.destino)
    if (!origen || !destino) return null
    const iOrigen = indicePuntoMasCercano(puntos, origen.lat, origen.lng)
    const iDestino = indicePuntoMasCercano(puntos, destino.lat, destino.lng)
    const [desde, hasta] = iOrigen <= iDestino ? [iOrigen, iDestino] : [iDestino, iOrigen]
    return puntos.slice(desde, hasta + 1)
  }, [tramoSeleccionado, rutaCircuitoActivo, circuitoActivo])
  // Espacio de lectura que ancla cada municipio del circuito (en el orden del
  // recorrido): el mismo (`espacioId`) del que salen el marcador y la parada
  // de la ruta -- por eso la tarjeta y la lista siempre coinciden con el punto.
  const espaciosCircuitoActivo = useMemo(() => {
    if (!circuitoActivo) return []
    const porId = new Map(circuitos.map(e => [e.id, e]))
    return circuitoActivo.municipios.flatMap(m => {
      const e = porId.get(m.espacioId)
      return e ? [e] : []
    })
  }, [circuitoActivo, circuitos])

  const circuitoCounts = useMemo(() => {
    const acc: Record<string, number> = {}
    circuitos.forEach(c => {
      acc[c.circuito] = (acc[c.circuito] || 0) + 1
    })
    return acc
  }, [circuitos])

  const deptGeoStyle = useCallback(
    (feature?: Feature): L.PathOptions => {
      const rawName: string = feature?.properties?.NOMBRE_DPT || feature?.properties?.name || ''
      const match = resolverDept(rawName, deptsSinDatos)
      const isActive = dept !== 'Todos' && !!match && normDept(match) === normDept(dept)
      return {
        color: isActive ? '#512DA8' : '#c8bee8',
        weight: isActive ? 2.5 : 0.7,
        fillColor: isActive ? '#512DA8' : 'transparent',
        fillOpacity: isActive ? 0.07 : 0,
        opacity: isActive ? 1 : 0.55,
      }
    },
    [dept, deptsSinDatos]
  )

  // Los departamentos ya no se seleccionan haciendo click/hover en el mapa
  // -- eso solo pasa desde el panel (pestaña Territorio) ahora. Navegar
  // tocando el mapa se sentía complejo, y de paso esto evitaba que la
  // etiqueta del departamento ("Cordoba"...) apareciera flotando encima de
  // las tarjetas de biblioteca de un circuito.

  // ── Entidades filtradas por capa + departamento ────────────────
  const entidadesFiltradas = useMemo(
    () =>
      entidades.filter(
        e =>
          (capa === 'general' || e.tipo === capa) && (dept === 'Todos' || e.departamento === dept)
      ),
    [capa, dept]
  )

  const rutasFiltradas = useMemo(
    () => (rutasOn ? rutas.filter(r => dept === 'Todos' || r.departamentos.includes(dept)) : []),
    [rutasOn, dept]
  )

  // ── Ranking por departamento ───────────────────────────────────
  const rankingDepts = useMemo(() => {
    const counts: Record<string, number> = {}
    entidades.forEach(e => {
      if (capa === 'general' || e.tipo === capa)
        counts[e.departamento] = (counts[e.departamento] || 0) + 1
    })
    return Object.entries(counts)
      .map(([d, n]) => ({ dept: d, count: n }))
      .sort((a, b) => b.count - a.count)
  }, [capa])

  const maxCount = rankingDepts[0]?.count ?? 1

  // ── Tabla: conteos por dept × tipo ────────────────────────────
  const tablaDatos = useMemo(() => {
    const rows: Record<string, Record<TipoEntidad, number>> = {}
    entidades.forEach(e => {
      if (!rows[e.departamento])
        rows[e.departamento] = { nodo: 0, infraestructura: 0, evento: 0, espacio_comunitario: 0 }
      rows[e.departamento][e.tipo]++
    })
    return Object.entries(rows)
      .map(([d, tipos]) => ({
        dept: d,
        ...tipos,
        total: Object.values(tipos).reduce((a, b) => a + b, 0),
      }))
      .sort((a, b) => b.total - a.total)
  }, [])

  return (
    <div className="mcirc">
      {/* ══ TÍTULO ═════════════════════════════════════════════════ */}
      <div className="mcirc__header-top">
        <h2 className="mcirc__main-title">Mapa de circulación cultural</h2>
      </div>
      {/* ══ VENTANAS: mapa / gráfico / tabla -- antes había indicadores
          de capa (general/biblioteca/museo...) aquí; ya no aplican con
          circuitos siempre activos, así que este espacio pasa a ser el
          selector de las vistas que sí tenemos. ═══════════════════════ */}
      <div className="mcirc__tabs mcirc__tabs--vista">
        <button
          className={`mcirc__view-btn${vista === 'mapa' ? ' mcirc__view-btn--active' : ''}`}
          onClick={() => setVista('mapa')}
          title="Vista mapa"
        >
          <IconMapa />
          <span>Mapa</span>
        </button>
        <button
          className={`mcirc__view-btn${vista === 'grafico' ? ' mcirc__view-btn--active' : ''}`}
          onClick={() => setVista('grafico')}
          title="Vista gráfico"
        >
          <IconGrafico />
          <span>Gráfico</span>
        </button>
        <button
          className={`mcirc__view-btn${vista === 'tabla' ? ' mcirc__view-btn--active' : ''}`}
          onClick={() => setVista('tabla')}
          title="Vista tabla"
        >
          <IconTabla />
          <span>Tabla</span>
        </button>
      </div>

      {/* ══ CUERPO PRINCIPAL ═══════════════════════════════════════ */}
      <div className="mcirc__body" style={estiloTemaCircuito}>
        {/* ── SIDEBAR ──────────────────────────────────────────── */}
        <aside className="mcirc__sidebar mcirc__panel mcirc__panel--filters">
          {/* Card 1: Morada — Mapa ecosistémico */}
          <div className="mcirc__card mcirc__card--purple">
            <h2 className="mcirc__sidebar-title">Circulación Cultural</h2>
          </div>

          {/* Circuitos propuestos — primer ejemplo del patron seleccionar -> resaltar */}
          {mostrarCircuitos && (
            <div className="mcirc__card mcirc__card--white mcirc__circuitos-propuestos">
              <span className="mcirc__sec-label">TIPO DE CIRCUITO</span>
              <TipoTabsCarrusel
                activo={tipoCircuitoActivo}
                onElegir={key => setTipoCircuitoActivo(t => (t === key ? null : key))}
              />
              <span className="mcirc__sec-label" style={{ marginTop: '10px' }}>
                CIRCUITOS PROPUESTOS
              </span>
              {regionesPropuestas.length > 0 ? (
                <div className="mcirc__region-lista">
                  {regionesPropuestas.map(([region, circuitosDeRegion]) => {
                    const seleccionada = regionActiva === region
                    return (
                      <FichaDesplegable
                        key={region}
                        titulo={`${region} (${circuitosDeRegion.length})`}
                        abierto={seleccionada}
                        seleccionada={seleccionada}
                        ayuda={
                          seleccionada
                            ? 'Quitar la región y ver el mapa completo'
                            : 'Marcar la región en el mapa con sus rutas'
                        }
                        onToggle={() => elegirRegion(region)}
                      >
                        <ul className="mcirc__circuito-lista">
                          {circuitosDeRegion.map(c => (
                            <li key={c.id}>
                              <button
                                type="button"
                                className={`mcirc__circuito-item${circuitoActivo?.id === c.id ? ' mcirc__circuito-item--active' : ''}`}
                                onClick={() => elegirCircuito(c)}
                                aria-pressed={circuitoActivo?.id === c.id}
                              >
                                <span className="mcirc__circuito-item-region">{c.subregion}</span>
                                <span className="mcirc__circuito-item-nombre">{c.nombre}</span>
                              </button>
                            </li>
                          ))}
                        </ul>
                      </FichaDesplegable>
                    )
                  })}
                </div>
              ) : (
                <p className="mcirc__circuitos-vacio">
                  Aún no hay circuitos propuestos documentados de este tipo.
                </p>
              )}
            </div>
          )}

          {/* Card: Blanca — Detalle punto seleccionado */}
          {sel && (
            <div className="mcirc__card mcirc__card--white mcirc__detalle">
              <button className="mcirc__detalle-close" onClick={() => setSel(null)}>
                ✕
              </button>
              <span
                className="mcirc__detalle-tipo"
                style={{ background: TIPO_CONFIG[sel.tipo].color }}
              >
                {TIPO_CONFIG[sel.tipo].label}
              </span>
              <p className="mcirc__detalle-nombre">{sel.nombre}</p>
              <p className="mcirc__detalle-lugar">
                {sel.municipio} · {sel.departamento}
              </p>
              <p className="mcirc__detalle-desc">{sel.descripcion}</p>
            </div>
          )}
        </aside>

        {/* ── CONTENIDO PRINCIPAL -- el mapa inicia aquí mismo, sin
               cabecera encima (título y vista ya viven en el banner) ── */}
        <section
          className="mcirc__main mcirc__panel mcirc__panel--map"
          aria-label="Visualización del mapa"
        >
          {/* Vista mapa */}
          {vista === 'mapa' && (
            <div className="mcirc__map-card">
              <MapContainer
                bounds={COLOMBIA_BOUNDS}
                boundsOptions={{ padding: [10, 10] }}
                className={`mcirc__leaflet${panMode ? ' mcirc__leaflet--pan' : ''}`}
                scrollWheelZoom={false}
                dragging={false}
                doubleClickZoom={false}
                zoomControl
                preferCanvas
              >
                <MapController dept={dept} />
                <CircuitoZoomController
                  circuito={mostrarCircuitos ? circuitoActivo : null}
                  region={mostrarCircuitos && vistaRegion ? limitesRegion : null}
                />
                <PanController enabled={panMode} />
                <PanButton panMode={panMode} onToggle={() => setPanMode(v => !v)} />
                {/* Esri Light Gray (base + etiquetas aparte): sin límites marítimos
                    confusos en el mar (a diferencia de los tiles estándar de OSM,
                    que dibujan el límite de aguas territoriales alrededor de islas
                    como San Andrés) y sin necesidad de API key. */}
                <TileLayer
                  url="https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}"
                  attribution="Tiles &copy; Esri"
                  maxNativeZoom={16}
                />
                <TileLayer
                  url="https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}"
                  maxNativeZoom={16}
                />

                {/* Contornos de departamentos */}
                {geoData && (
                  <GeoJSON key={dept} data={geoData} style={deptGeoStyle} interactive={false} />
                )}

                {!mostrarCircuitos &&
                  rutasFiltradas.map(r => (
                    <Polyline
                      key={r.id}
                      positions={r.puntos}
                      pathOptions={{ color: r.color, weight: 1.5, opacity: 0.55, dashArray: '8 5' }}
                    >
                      <Tooltip sticky>
                        <strong>{r.nombre}</strong>
                      </Tooltip>
                    </Polyline>
                  ))}

                {!mostrarCircuitos &&
                  entidadesFiltradas
                    .filter(e => e.tipo !== 'nodo')
                    .map(e => (
                      <CircleMarker
                        key={e.id}
                        center={[e.lat, e.lng]}
                        radius={radioForEntity(e)}
                        pathOptions={{
                          fillColor: TIPO_CONFIG[e.tipo].color,
                          color: '#fff',
                          weight: 0.6,
                          fillOpacity: 0.82,
                        }}
                        eventHandlers={{ click: () => setSel(e) }}
                      >
                        <Tooltip direction="top" offset={[0, -4]}>
                          <strong>{e.nombre}</strong>
                          <br />
                          {e.municipio} · {e.departamento}
                        </Tooltip>
                      </CircleMarker>
                    ))}

                {!mostrarCircuitos &&
                  entidadesFiltradas
                    .filter(e => e.tipo === 'nodo')
                    .map(e => (
                      <Marker
                        key={e.id}
                        position={[e.lat, e.lng]}
                        icon={createNodoIcon(e)}
                        eventHandlers={{ click: () => setSel(e) }}
                      >
                        <Tooltip direction="top" offset={[0, -4]}>
                          <strong>{e.nombre}</strong>
                          <br />
                          {e.municipio} · {e.departamento}
                        </Tooltip>
                      </Marker>
                    ))}

                {/* Región elegida sin circuito abierto: solo la región marcada y sus rutas. */}
                {mostrarCircuitos && vistaRegion && circuitosRegion && (
                  <RegionLayer
                    key={regionActiva}
                    circuitos={circuitosRegion}
                    rutas={rutasDeRegion}
                    departamentos={departamentosRegion}
                    color={temaCircuitoActivo?.color ?? CIRCUITO_PROPUESTO_COLOR}
                    onElegirCircuito={elegirCircuito}
                  />
                )}
                {mostrarCircuitos && mostrarRutas && !vistaRegion && (
                  <RutasLineasLayer rutas={rutasLineasFiltradas} />
                )}
                {mostrarCircuitos && circuitoActivo && (
                  <CircuitoPropuestoLayer
                    key={circuitoActivo.id}
                    circuito={circuitoActivo}
                    poligonos={municipiosCircuitos}
                    espacios={espaciosCircuitoActivo}
                    rutaReal={rutaCircuitoActivo}
                    mostrarRuta={mostrarRutaCircuito}
                    segmentoResaltado={segmentoTramoSeleccionado}
                    espacioMarcado={espacioMarcado}
                    puntosFondo={puntosFondo}
                  />
                )}
                {mostrarCircuitos && !vistaRegion && (
                  <CircuitosLayer circuitos={circuitosFiltradosPorTipo} />
                )}
              </MapContainer>

              <div className="mcirc__leyenda">
                <span className="mcirc__leyenda-title">LEYENDA</span>
                {mostrarCircuitos
                  ? Object.entries(CIRCUITO_CONFIG).map(([key, cfg]) => (
                      <span key={key} className="mcirc__leyenda-item">
                        <span className="mcirc__leyenda-dot" style={{ background: cfg.color }} />
                        {cfg.label} ({circuitoCounts[key] ?? 0})
                      </span>
                    ))
                  : (Object.keys(TIPO_CONFIG) as TipoEntidad[]).map(t => (
                      <span key={t} className="mcirc__leyenda-item">
                        {t === 'nodo' ? (
                          <svg
                            viewBox="0 0 12 12"
                            width="10"
                            height="10"
                            className="mcirc__leyenda-diamond"
                          >
                            <polygon
                              points="6,0.5 11.5,6 6,11.5 0.5,6"
                              fill={TIPO_CONFIG[t].color}
                            />
                          </svg>
                        ) : (
                          <span
                            className="mcirc__leyenda-dot"
                            style={{ background: TIPO_CONFIG[t].color }}
                          />
                        )}
                        {TIPO_CONFIG[t].label}
                      </span>
                    ))}
                {!mostrarCircuitos && rutasOn && (
                  <span className="mcirc__leyenda-item">
                    <span className="mcirc__leyenda-dash" />
                    Rutas de circulación
                  </span>
                )}
                {mostrarCircuitos && mostrarRutas && (
                  <span
                    className="mcirc__leyenda-item"
                    title="Comunidades sin carretera (acceso fluvial/aéreo) o islas"
                  >
                    <span className="mcirc__leyenda-dash" />
                    Sin conexión vial (línea recta)
                  </span>
                )}
              </div>
            </div>
          )}

          {/* Vista gráfico */}
          {vista === 'grafico' && (
            <div className="mcirc__chart-wrap">
              <div className="mcirc__chart-title">
                <span className="mcirc__sec-label-dark">RANKING TERRITORIAL</span>
                <h3>Departamentos con mayor circulación</h3>
              </div>
              <div className="mcirc__chart-list">
                {rankingDepts.map((item, idx) => (
                  <div key={item.dept} className="mcirc__chart-row">
                    <span className="mcirc__chart-rank">{idx + 1}</span>
                    <div className="mcirc__chart-info">
                      <div className="mcirc__chart-top">
                        <span className="mcirc__chart-dept">{item.dept}</span>
                        <span className="mcirc__chart-cnt">
                          {item.count} <small>registros</small>
                        </span>
                      </div>
                      <div className="mcirc__chart-bar">
                        <div
                          className="mcirc__chart-fill"
                          style={{ width: `${(item.count / maxCount) * 100}%` }}
                        />
                      </div>
                      <span className="mcirc__chart-pct">
                        {Math.round((item.count / entidades.length) * 100)}% del total
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Vista tabla */}
          {vista === 'tabla' && (
            <div className="mcirc__tabla-wrap">
              <div className="mcirc__chart-title">
                <span className="mcirc__sec-label-dark">CONSULTA ESPECIALIZADA</span>
                <h3>Lectura por departamento</h3>
              </div>
              <div className="mcirc__tabla-scroll">
                <table className="mcirc__tabla">
                  <thead>
                    <tr>
                      <th>Departamento</th>
                      <th>Nodos</th>
                      <th>Infraestr.</th>
                      <th>Eventos</th>
                      <th>Espacios</th>
                      <th>Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tablaDatos.map(row => (
                      <tr
                        key={row.dept}
                        className={dept === row.dept ? 'mcirc__tabla-row--active' : ''}
                        onClick={() => setDept(d => (d === row.dept ? 'Todos' : row.dept))}
                        style={{ cursor: 'pointer' }}
                      >
                        <td className="mcirc__tabla-dept">{row.dept}</td>
                        <td>{row.nodo || '—'}</td>
                        <td>{row.infraestructura || '—'}</td>
                        <td>{row.evento || '—'}</td>
                        <td>{row.espacio_comunitario || '—'}</td>
                        <td className="mcirc__tabla-total">{row.total}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>

        {/* ── PANEL LECTURA RÁPIDA ──────────────────────────────── */}
        <aside className="mcirc__stats mcirc__panel mcirc__panel--details">
          {mostrarCircuitos && circuitoActivo && (
            <div className="mcirc__ficha-circuito">
              <div className="mcirc__ficha-info">
                <span className="mcirc__sec-label">CIRCUITO SELECCIONADO</span>
                <strong className="mcirc__ficha-nombre">{circuitoActivo.nombre}</strong>
              </div>
              {errorDatos && (
                <p className="mcirc__ficha-nota mcirc__ficha-nota--error" role="alert">
                  No se pudieron cargar todos los datos del mapa. Revisa tu conexión y vuelve a
                  cargar la página.
                </p>
              )}
              <FichaDesplegable
                titulo="Información"
                abierto={infoAbierta}
                onToggle={() => setInfoAbierta(v => !v)}
              >
                <div className="mcirc__ficha-fila">
                  <span>Región</span>
                  <strong>
                    {circuitoActivo.region} · {circuitoActivo.subregion}
                  </strong>
                </div>
                <div className="mcirc__ficha-fila">
                  <span>Nodo principal</span>
                  <strong>
                    {
                      circuitoActivo.municipios.find(
                        m => m.divipola === circuitoActivo.nodoPrincipalDivipola
                      )?.nombre
                    }
                  </strong>
                </div>
                <div className="mcirc__ficha-fila">
                  <span>Recorrido</span>
                  <strong>{circuitoActivo.recorridoTexto}</strong>
                </div>
              </FichaDesplegable>
              <FichaDesplegable
                titulo={`Puntos del circuito (${espaciosCircuitoActivo.length})`}
                abierto={puntosAbiertos}
                onToggle={() => setPuntosAbiertos(v => !v)}
              >
                <ul className="mcirc__ficha-espacios">
                  {circuitoActivo.municipios.map(m => {
                    // Bibliotecas primero -- son el foco del circuito, el
                    // resto de tipo_lugar (centro histórico, etc.) va detrás.
                    const deEsteMunicipio = espaciosCircuitoActivo
                      .filter(e => e.id === m.espacioId)
                      .slice()
                      .sort(
                        (a, b) =>
                          Number(esBiblioteca(b.tipo_lugar)) - Number(esBiblioteca(a.tipo_lugar))
                      )
                    return (
                      <li key={m.divipola} className="mcirc__ficha-espacios-municipio">
                        <strong>{m.nombre}</strong>
                        {deEsteMunicipio.length === 0 ? (
                          circuitos.length > 0 && (
                            <span className="mcirc__ficha-espacio-vacio">
                              Sin espacios registrados en el cruce de datos
                            </span>
                          )
                        ) : (
                          <ul className="mcirc__espacio-lista">
                            {deEsteMunicipio.map(e => {
                              const marcado = espacioMarcado === e.id
                              return (
                                <li key={e.id}>
                                  <button
                                    type="button"
                                    className={`mcirc__espacio-item${marcado ? ' mcirc__espacio-item--activo' : ''}`}
                                    onClick={() =>
                                      setEspacioMarcado(id => (id === e.id ? null : e.id))
                                    }
                                    aria-pressed={marcado}
                                    title="Marcarlo en el mapa"
                                  >
                                    <span className="mcirc__espacio-icono">
                                      <IconEspacio tipoLugar={e.tipo_lugar} />
                                    </span>
                                    <span className="mcirc__espacio-texto">
                                      <strong>
                                        {formatearNombreBiblioteca(e.nombre, [
                                          e.municipio,
                                          e.departamento,
                                        ])}
                                      </strong>
                                      <span className="mcirc__espacio-sub">
                                        {subtituloEspacio(e)}
                                      </span>
                                      {e.direccion && (
                                        <span className="mcirc__espacio-dir">
                                          {aTitulo(e.direccion)}
                                        </span>
                                      )}
                                    </span>
                                  </button>
                                </li>
                              )
                            })}
                          </ul>
                        )}
                      </li>
                    )
                  })}
                </ul>
              </FichaDesplegable>
              {rutaCircuitoActivo ? (
                <FichaDesplegable
                  titulo={`Ruta y tramos (${rutaCircuitoActivo.tramos?.length ?? 0})`}
                  abierto={rutaAbierta}
                  onToggle={() => setRutaAbierta(v => !v)}
                >
                  {totalesRutaActiva ? (
                    <div className="mcirc__ficha-fila">
                      <span>Distancia y tiempo en carro</span>
                      <strong>
                        {totalesRutaActiva.km} km · {totalesRutaActiva.min} min
                      </strong>
                    </div>
                  ) : (
                    // Hay ruta (el orden de paradas es real), pero sin carretera que las conecte --
                    // el mapa la dibuja en línea recta entre los municipios: no se inventan ni
                    // distancia ni tiempo en carro para un tramo que no se recorre en carro.
                    (!rutaCircuitoActivo.tramos || rutaCircuitoActivo.tramos.length === 0) && (
                      <p className="mcirc__ficha-nota">
                        Sin conexión vial detectada entre estos municipios — el mapa muestra el
                        recorrido en línea recta; el acceso real es fluvial o aéreo.
                      </p>
                    )
                  )}
                  {rutaCircuitoActivo.tramos && rutaCircuitoActivo.tramos.length > 0 && (
                    <>
                      <span className="mcirc__ficha-tramos-ayuda">
                        Toca un tramo para marcarlo en el mapa
                      </span>
                      <ul className="mcirc__tramo-lista">
                        {rutaCircuitoActivo.tramos.map((t, ti) => {
                          const activo = tramoSeleccionado === ti
                          return (
                            <li key={ti}>
                              <button
                                type="button"
                                className={`mcirc__tramo-item${activo ? ' mcirc__tramo-item--activo' : ''}`}
                                onClick={() =>
                                  setTramoSeleccionado(sel => (sel === ti ? null : ti))
                                }
                                aria-pressed={activo}
                              >
                                <span className="mcirc__tramo-ruta">
                                  {t.origen} → {t.destino}
                                </span>
                                <span className="mcirc__tramo-datos">
                                  {t.distancia_km} km · {Math.round(t.duracion_min)} min
                                  {t.tipo_via ? ` · ${t.tipo_via}` : ''}
                                  {t.via_principal ? ` · ${t.via_principal}` : ''}
                                </span>
                              </button>
                            </li>
                          )
                        })}
                      </ul>
                    </>
                  )}
                </FichaDesplegable>
              ) : (
                rutasLineas.length > 0 && (
                  <p className="mcirc__ficha-nota">
                    Aún no hay ruta vial real calculada para este recorrido — se muestra el orden de
                    paradas únicamente.
                  </p>
                )
              )}
              <div className="mcirc__ficha-fila">
                <span>Librería independiente</span>
                {esPendiente(circuitoActivo.libreriaIndependiente) ? (
                  <strong className="mcirc__ficha-pendiente">Por verificar</strong>
                ) : (
                  <strong>{circuitoActivo.libreriaIndependiente}</strong>
                )}
              </div>
            </div>
          )}

          {/* Sin circuito activo (tipo elegido pero aún sin un circuito
              propuesto específico, o deseleccionado a mano): antes esto
              caía en el dashboard nacional viejo (museos/teatros por
              depto), que no tiene nada que ver con circuitos de lectura.
              Mismo lenguaje visual que la ficha (franja del color del
              tipo activo) en vez de esa otra estética. */}
          {!circuitoActivo && (
            <div className="mcirc__ficha-vacia">
              <span className="mcirc__ficha-vacia-icono">
                {tipoCircuitoActivo === 'Circuito Libro' ? <IconLibro /> : <IconLugar />}
              </span>
              {regionActiva && circuitosRegion ? (
                <>
                  <span className="mcirc__sec-label">REGIÓN SELECCIONADA</span>
                  <strong className="mcirc__ficha-vacia-titulo">{regionActiva}</strong>
                  <p className="mcirc__ficha-vacia-desc">
                    {circuitosRegion.length === 1
                      ? '1 circuito'
                      : `${circuitosRegion.length} circuitos`}
                    {tipoCircuitoActivo ? ` de ${CIRCUITO_CONFIG[tipoCircuitoActivo].label}` : ''} ·{' '}
                    {new Set(circuitosRegion.flatMap(c => c.municipios.map(m => m.divipola))).size}{' '}
                    municipios
                  </p>
                  <p className="mcirc__ficha-vacia-desc">
                    Elige un circuito en el panel izquierdo, o toca su ruta en el mapa, para ver
                    aquí sus bibliotecas, la ruta y los tramos.
                  </p>
                </>
              ) : regionesPropuestas.length === 0 ? (
                <>
                  <strong className="mcirc__ficha-vacia-titulo">Sin circuitos propuestos</strong>
                  <p className="mcirc__ficha-vacia-desc">
                    Aún no hay circuitos propuestos documentados
                    {tipoCircuitoActivo ? ` de ${CIRCUITO_CONFIG[tipoCircuitoActivo].label}` : ''}.
                  </p>
                </>
              ) : (
                <>
                  <strong className="mcirc__ficha-vacia-titulo">Ninguna región seleccionada</strong>
                  <p className="mcirc__ficha-vacia-desc">
                    Elige una región en &ldquo;Circuitos propuestos&rdquo;, en el panel izquierdo,
                    para ver en el mapa solo sus rutas, y luego uno de sus circuitos para ver aquí
                    sus bibliotecas y los tramos.
                  </p>
                </>
              )}
            </div>
          )}
        </aside>
      </div>
    </div>
  )
}
