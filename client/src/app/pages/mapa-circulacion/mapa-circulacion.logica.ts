// Lógica pura del mapa de circulación, portada VERBATIM desde el cliente React
// que existió en `client/src/pages/MapaCirculacion.tsx` hasta que Angular lo
// reemplazó (ver 798999e; el original sigue en la historia de git): constantes,
// tipos, geometría, mallas de colisión, solvers de etiquetas y encuadres. Nada
// de esto depende de React (ni de Angular): solo de Leaflet y de los datos del
// proyecto, así que se mueve tal cual -- mismos nombres, mismos números, mismos
// comentarios. Los componentes de mapa viven aparte.
import * as L from 'leaflet'
import type { TipoEntidad, EntidadCultural } from '@/data/nodosCulturales'
import type { CircuitoPropuesto } from '@/data/circuitosPropuestos'

// Bounds de Colombia para el centrado automático
export const COLOMBIA_BOUNDS: [[number, number], [number, number]] = [
  [1.5, -79.0],
  [14.2, -66.8],
]

// Normaliza nombre de departamento para comparación
export function normDept(s: string) {
  return s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\./g, '').trim()
}

// Nombres del GeoJSON → nuestros nombres (casos especiales)
export const DEPT_MAP: Record<string, string> = {
  bogota: 'Cundinamarca',
  'bogota dc': 'Cundinamarca',
  'distrito capital': 'Cundinamarca',
  'archipielago de san andres': 'San Andrés y Providencia',
  'san andres providencia y santa catalina': 'San Andrés y Providencia',
}

export function resolverDept(rawName: string, deptsSinDatos: Set<string>): string | null {
  const norm = normDept(rawName)
  const mapped = DEPT_MAP[norm]
  if (mapped) return mapped
  return [...deptsSinDatos].find(d => normDept(d) === norm) ?? null
}

export type CapaActiva = TipoEntidad | 'general'
export type VistaActiva = 'mapa' | 'grafico' | 'agenda'

// ── Circuitos reales (Espacios_Capas_con_ruta.xlsx + tabla_circuitos.xlsx) ──
export interface EspacioCircuito {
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
export interface Tramo {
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

export interface RutaLinea {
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
export function indicePuntoMasCercano(
  puntos: [number, number][],
  lat: number,
  lng: number
): number {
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
export function totalesDeRuta(ruta: RutaLinea | null): { km: number; min: number } | null {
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

export const CIRCUITO_CONFIG: Record<string, { color: string; label: string }> = {
  'Circuito Patrimonio': { color: '#B45309', label: 'Patrimonio' },
  'Circuito Libro': { color: '#0EA5E9', label: 'Libro' },
  'Circuito Sonoro': { color: '#DB2777', label: 'Sonoro' },
  'Circuito Escénico': { color: '#7C3AED', label: 'Escénico' },
  'Nodos Mercados': { color: '#CA8A04', label: 'Mercados' },
  'Nodos BICN': { color: '#0D9488', label: 'Nodos BICN' },
}

export const DEFAULT_CIRCUITO_PATH: L.PathOptions = {
  fillColor: '#999',
  color: '#fff',
  weight: 0.5,
  fillOpacity: 0.85,
}
export const CIRCUITO_PATH_OPTIONS: Record<string, L.PathOptions> = Object.fromEntries(
  Object.entries(CIRCUITO_CONFIG).map(([key, cfg]) => [
    key,
    { fillColor: cfg.color, color: '#fff', weight: 0.5, fillOpacity: 0.85 },
  ])
)

export const RUTA_LINE_OPTIONS: Record<string, L.PathOptions> = Object.fromEntries(
  Object.entries(CIRCUITO_CONFIG).map(([key, cfg]) => [
    key,
    { color: cfg.color, weight: 2.5, opacity: 0.75, dashArray: '8 6' },
  ])
)
export const RUTA_LINE_SIN_VIA: L.PathOptions = {
  color: '#999',
  weight: 2,
  opacity: 0.5,
  dashArray: '5 5',
}

// ── Circuitos propuestos: seleccionar -> sombrear municipios reales ──
// Seleccionar un circuito propuesto resalta sus municipios (polígono REAL del
// DANE, municipios_circuitos.geojson) y marca su nodo principal. Los
// circuitos (y el espacio de lectura que ancla cada municipio) viven en
// src/data/circuitosPropuestos.ts.

export const CIRCUITO_PROPUESTO_COLOR = CIRCUITO_CONFIG['Circuito Libro'].color

// El nodo principal conserva un anillo; cada parada muestra el símbolo de su familia.
// El nodo principal lleva un tono más oscuro del mismo color de la familia --
// con tantas cosas ancladas en ese mismo punto (ícono, su propia tarjeta, a
// veces su biblioteca), necesita distinguirse a simple vista del resto, pero
// sigue siendo reconocible como de la paleta de su tipo de circuito, no un
// azul fijo ajeno a Patrimonio/Sonoro/Escénico/Mercados/BICN.
// Los símbolos coinciden con los que ya usa el resumen del panel izquierdo.
const SIMBOLO_NODO_POR_TIPO: Record<string, string> = {
  'Circuito Patrimonio': '<path d="M3 9 12 4l9 5M4 10h16M6 20h12M7 10v10M12 10v10M17 10v10"/>',
  'Circuito Libro': '<path d="M12 6c-2.5-2-5.5-2.5-9-2v14c3.5-.5 6.5 0 9 2 2.5-2 5.5-2.5 9-2V4c-3.5-.5-6.5 0-9 2ZM12 6v14"/>',
  'Circuito Sonoro': '<path d="M9 18V6l10-2v12M9 9l10-2"/><circle cx="6" cy="18" r="3"/><circle cx="16" cy="16" r="3"/>',
  'Circuito Escénico': '<path d="M3 4h18M5 4v13l4-3 3 3 3-3 4 3V4M3 20h18"/>',
  'Nodos Mercados': '<path d="M3 10 5 4h14l2 6M3 10h18M5 10v10h14V10M9 20v-6h6v6"/>',
  'Nodos BICN': '<circle cx="12" cy="4" r="2"/><circle cx="5" cy="18" r="2"/><circle cx="19" cy="18" r="2"/><path d="m11 6-5 10m7-10 5 10M7 18h10"/>',
}
const SIMBOLO_NODO_GENERICO = '<path d="M12 21s7-5.5 7-11a7 7 0 1 0-14 0c0 5.5 7 11 7 11Z"/><circle cx="12" cy="10" r="2.5"/>'

export function oscurecer(hex: string, cantidad: number): string {
  const n = parseInt(hex.slice(1), 16)
  const canal = (despl: number) =>
    Math.round(((n >> despl) & 255) * (1 - cantidad))
      .toString(16)
      .padStart(2, '0')
  return `#${canal(16)}${canal(8)}${canal(0)}`
}
export function construirIconoNodo(principal: boolean, colorBase: string, tipo: string): L.DivIcon {
  const color = principal ? oscurecer(colorBase, 0.32) : colorBase
  const simbolo = SIMBOLO_NODO_POR_TIPO[tipo] ?? SIMBOLO_NODO_GENERICO
  const html = principal
    ? `<svg viewBox="0 0 42 42" width="42" height="42" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <circle cx="21" cy="21" r="18.5" fill="white" stroke="${color}" stroke-width="3"/>
        <circle cx="21" cy="21" r="14" fill="${color}"/>
        <g transform="translate(13 13) scale(.67)" fill="none" stroke="white" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${simbolo}</g>
      </svg>`
    : `<svg viewBox="0 0 28 28" width="28" height="28" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <circle cx="14" cy="14" r="12" fill="${color}" stroke="white" stroke-width="1.5"/>
        <g transform="translate(6 6) scale(.67)" fill="none" stroke="white" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${simbolo}</g>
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
export const ICONOS_NODO_POR_TIPO: Record<string, { principal: L.DivIcon; secundario: L.DivIcon }> =
  Object.fromEntries(
    Object.entries(CIRCUITO_CONFIG).map(([key, cfg]) => [
      key,
      {
        principal: construirIconoNodo(true, cfg.color, key),
        secundario: construirIconoNodo(false, cfg.color, key),
      },
    ])
  )
export const ICONOS_NODO_GENERICOS = {
  principal: construirIconoNodo(true, '#4B3C89', ''),
  secundario: construirIconoNodo(false, '#4B3C89', ''),
}

// Los datos vienen en MAYÚSCULAS ("BIBLIOTECA PÚBLICA MUNICIPAL DE SAN PELAYO"):
// pasa a "Título" como se escribe un nombre propio en español -- conectores
// (de, del, la, y...) en minúscula salvo al empezar el texto o una cita.
export const CONECTORES_MINUSCULA = new Set([
  'de',
  'del',
  'la',
  'las',
  'los',
  'el',
  'y',
  'e',
  'en',
  'con',
])
export const ARTICULOS = new Set(['el', 'la', 'los', 'las'])
export function aTitulo(texto: string): string {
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
export const sinTildes = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
// "BIBLIOTECA PÚBLICA MUNICIPAL FRANCISCO PRADO VILLANUEVA" -> "Francisco
// Prado Villanueva" -- el tipo ya lo dice el ícono (libro) y la segunda línea
// de la tarjeta, sobra repetirlo. Lo mismo el "DE <municipio/departamento>"
// que a veces sigue ("... DE CERETÉ RAFAEL MILANÉS GARCÍA" -> "Rafael Milanés
// García"). Si tras quitarlo no queda un nombre propio ("... MUNICIPAL DE SAN
// PELAYO"), el título es el tipo con su lugar: "Biblioteca Municipal de San
// Pelayo". `lugares` = municipio y departamento del espacio.
export function formatearNombreBiblioteca(nombreOriginal: string, lugares: string[]): string {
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
export const esPendiente = (valor: string) => valor.trim().toLowerCase() === 'verificar'

// Segunda línea de la tarjeta y de la lista: "Biblioteca · Municipal". Si el NOMBRE
// dice "distrital" manda sobre la columna de descripción del dataset (que dice
// MUNICIPAL): antes el título y el subtítulo de la tarjeta se contradecían.
export function subtituloEspacio(e: {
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
export const BANDERIN_RADIO_PX = 115
// Caja con que los nombres de municipio esquivan una tarjeta (la real se monta
// después de la colocación, así que se estima): medidas reales 95-118 x 77-137 px,
// centrada a BANDERIN_RADIO_PX del municipio.
export const TARJETA_BANDERIN_ANCHO_PX = 124
export const TARJETA_BANDERIN_ALTO_PX = 142

// Las tarjetas de biblioteca (banderín) solo se muestran a partir de este
// zoom -- con el circuito completo a la vista (zoom 10-11, ver
// CircuitoZoomController) todas a la vez satura el mapa. Mismo nivel que ya
// se usa para "acercarse a este nodo" al hacer click, así que aparecen justo
// cuando el usuario llega ahí, no antes.
export const ZOOM_TARJETAS_BIBLIOTECA = 13

// Ángulo (radianes) en el que "abre" cada municipio: opuesto a su vecino más
// cercano DENTRO del circuito, no al centroide general -- dos municipios
// cercanos entre sí (San Pelayo/Cereté, ~10km) pueden caer del mismo lado
// del centroide global y chocar si solo se mira "hacia afuera del conjunto".
// Alejarse del vecino más próximo separa consistentemente cada banderín del
// resto del circuito -- la mejor distribución posible sin cruzarlos.
export function calcularAnguloBase(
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
export function separarAngulosCercanos(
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
export function calcularBanderinPixeles(anguloBase: number): {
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
export type DireccionEtiqueta = 'top' | 'bottom' | 'right' | 'left'
// Distancia mínima (px) que debe quedar entre dos elementos del mapa para no
// considerarlos en choque (marcadores, etiquetas, nombres).
export const MARGEN_CHOQUE_PX = 4
// Aire que se le pide a la etiqueta del nodo respecto de la ruta.
export const MARGEN_RUTA_ETIQUETA_NODO_PX = 10
// [x, y, ancho, alto] en píxeles de pantalla (cualquier origen consistente).
export type Recta = [number, number, number, number]
export type Punto = { x: number; y: number }
export const rectaChocaRecta = (a: Recta, b: Recta, margen = MARGEN_CHOQUE_PX) =>
  a[0] < b[0] + b[2] + margen &&
  a[0] + a[2] + margen > b[0] &&
  a[1] < b[1] + b[3] + margen &&
  a[1] + a[3] + margen > b[1]
export const rectaChocaCirculo = (
  rc: Recta,
  c: Punto & { r: number },
  margen = MARGEN_CHOQUE_PX
) => {
  const cx = Math.max(rc[0], Math.min(c.x, rc[0] + rc[2]))
  const cy = Math.max(rc[1], Math.min(c.y, rc[1] + rc[3]))
  return Math.hypot(c.x - cx, c.y - cy) < c.r + margen
}
export const dentroDeRecta = (r: Recta, marco: Recta) =>
  r[0] >= marco[0] &&
  r[1] >= marco[1] &&
  r[0] + r[2] <= marco[0] + marco[2] &&
  r[1] + r[3] <= marco[1] + marco[3]
// ¿El segmento a-b toca el rectángulo r? (Liang-Barsky)
export function segmentoToca(a: Punto, b: Punto, r: Recta): boolean {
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
export const ETIQUETA_NODO_ALTO_PX = 25
export const ICONO_NODO_RADIO_PX = 21
export const ICONO_SECUNDARIO_LADO_PX = 28
// Zona de los controles de zoom y de "mano" (arriba a la izquierda del mapa):
// nada del circuito debe quedar debajo.
export const CONTROLES_MAPA_APROX: Recta = [10, 10, 36, 118]
// Aire entre el borde del ícono del nodo y su etiqueta: los 3 px del offset que
// damos + los 6 px de margen propio de .leaflet-tooltip-{top,bottom,left,right}.
// Medido con Leaflet real: queda en 9 px en las cuatro direcciones.
export const OFFSET_AIRE_NODO_PX = 3
export const MARGEN_TOOLTIP_LEAFLET_PX = 6
export const AIRE_ETIQUETA_NODO_PX = OFFSET_AIRE_NODO_PX + MARGEN_TOOLTIP_LEAFLET_PX
// Offset de Leaflet por dirección: el tooltip del ícono ancla en su borde
// SUPERIOR (tooltipAnchor [0,-21]) y Leaflet suma ese ancla en todas las
// direcciones -- de ahí el 2r+3 de "bottom" y el +21 en right/left.
export const OFFSET_ETIQUETA_NODO: Record<DireccionEtiqueta, [number, number]> = {
  top: [0, -OFFSET_AIRE_NODO_PX],
  bottom: [0, 2 * ICONO_NODO_RADIO_PX + OFFSET_AIRE_NODO_PX],
  right: [ICONO_NODO_RADIO_PX + OFFSET_AIRE_NODO_PX, ICONO_NODO_RADIO_PX],
  left: [-(ICONO_NODO_RADIO_PX + OFFSET_AIRE_NODO_PX), ICONO_NODO_RADIO_PX],
}
// Rectángulo de la etiqueta del nodo en cada dirección, con (px, py) = centro
// del ícono del nodo.
export function rectasEtiquetaNodo(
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
export type EntornoEtiquetaNodo = { vista: Recta; obstaculos: Recta[]; ruta: Punto[] | null }
export const ORDEN_DIRECCIONES: DireccionEtiqueta[] = ['top', 'bottom', 'right', 'left']
export function elegirDireccionEtiquetaNodo(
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
export const PASO_BUSQUEDA_PX = 8
export const CELDA_PX = 4 // resolución de las máscaras de polígono, ruta y puntos
export const MARGEN_ENTRE_NOMBRES_PX = 14
export const MARGEN_VISTA_NOMBRES_PX = 16
export const HOLGURA_RUTA_TOQUE_CELDAS = 1 // "toca la ruta": ~4-8 px a cada lado del trazo
export const HOLGURA_RUTA_CERCA_CELDAS = 3 // "queda cerca de la ruta": ~12-16 px
export const RADIO_PUNTO_FONDO_PX = 7 // puntito de otra biblioteca (radio 4) + aire
// Un nombre más cerca de OTRO marcador que del suyo se lee como del vecino: ese
// sitio solo se usa si no hay uno mejor (equivale a alejarlo tantos px de su ancla).
export const PENALIZACION_NOMBRE_AMBIGUO_PX = 80

// Qué se le pide a un sitio candidato para un nombre. Los campos ausentes no se
// exigen. `cobInt` = fracción del nombre dentro del polígono ENCOGIDO una celda
// (o sea, con ~4 px de aire al contorno); `cob` = dentro del polígono sin encoger;
// `sinPegado` = a AIRE_NOMBRE_MARCADOR_PX o más de cualquier marcador.
export type NivelNombre = {
  cobInt?: number
  cob?: number
  sinCercaRuta?: boolean
  sinRuta?: boolean
  sinPunto?: boolean
  sinPegado?: boolean
}
export const AIRE_NOMBRE_MARCADOR_PX = 8
// De la más estricta a la más laxa. Se prefiere salirse un poco del polígono antes
// que quedar sobre la ruta, y ambas antes que ir a caballo del límite.
export const NIVELES_NOMBRE: NivelNombre[] = [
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
export const PASOS_NOMBRE: { nivel: NivelNombre; compacto: boolean }[] = NIVELES_NOMBRE.flatMap(
  nivel => [
    { nivel, compacto: false },
    { nivel, compacto: true },
  ]
)
// Para dejar un nombre en el centroide que Leaflet le da (el estilo del ejemplo
// validado) en vez de buscarle otro sitio: bien adentro de su polígono, lejos de la
// ruta, de los puntitos y de los marcadores, y cerca de SU marcador (a lo sumo
// DISTANCIA_MAXIMA_CENTROIDE_PX y claramente más cerca que de cualquier otro: en el
// ejemplo cada nombre queda junto a su punto).
export const NIVEL_CENTROIDE: NivelNombre = {
  cobInt: 0.95,
  sinCercaRuta: true,
  sinPunto: true,
  sinPegado: true,
}
export const DISTANCIA_MAXIMA_CENTROIDE_PX = 140
export const RAZON_MAXIMA_VECINO_CENTROIDE = 0.75

// Máscara de la pantalla en celdas de CELDA_PX: 1 = celda ocupada (dentro de un
// polígono, cerca de la ruta, bajo un puntito). Permite medir "cuánto del nombre
// cae adentro" o "si lo toca la ruta" con unas decenas de lecturas, sin recorrer
// cada vértice.
export type Malla = { cols: number; filas: number; datos: Uint8Array }
export const crearMalla = (ancho: number, alto: number): Malla => {
  const cols = Math.ceil(ancho / CELDA_PX)
  const filas = Math.ceil(alto / CELDA_PX)
  return { cols, filas, datos: new Uint8Array(cols * filas) }
}
// Celdas de la malla que toca la recta r (recortadas a la malla).
export const celdasDe = (m: Malla, r: Recta) => ({
  c0: Math.max(0, Math.floor(r[0] / CELDA_PX)),
  c1: Math.min(m.cols - 1, Math.floor((r[0] + r[2]) / CELDA_PX)),
  f0: Math.max(0, Math.floor(r[1] / CELDA_PX)),
  f1: Math.min(m.filas - 1, Math.floor((r[1] + r[3]) / CELDA_PX)),
})
// Fracción de la recta r que cae en celdas marcadas.
export function fraccionMarcada(m: Malla, r: Recta): number {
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
export function hayMarca(m: Malla, r: Recta): boolean {
  const { c0, c1, f0, f1 } = celdasDe(m, r)
  for (let f = f0; f <= f1; f++) {
    for (let c = c0; c <= c1; c++) if (m.datos[f * m.cols + c]) return true
  }
  return false
}
// Marca las celdas cuyo centro cae dentro del polígono (regla par-impar, por filas).
// Vale también con huecos y con varias partes: cada anillo suma sus cruces.
export function rellenarAnillos(m: Malla, anillos: Punto[][]) {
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
export function encoger(m: Malla): Malla {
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
export function marcarPolilinea(m: Malla, ruta: Punto[], holgura: number) {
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
export function marcarCirculo(m: Malla, x: number, y: number, r: number) {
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
export function anillosDe(capa: L.Polygon): L.LatLng[][] {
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
export const CLASE_NOMBRE_DOS_LINEAS = 'mcirc__etiqueta-municipio--dos-lineas'
export const CLASE_NOMBRE_COMPACTO = 'mcirc__etiqueta-municipio--compacto'
export type VarianteNombre = { dosLineas: boolean; compacto: boolean; ancho: number; alto: number }
export const escaparHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
// Parte el nombre en dos líneas lo más parejas posible; null si es de una sola palabra.
export function partirNombreEnDos(nombre: string): [string, string] | null {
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
export function mostrarNombre(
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
export type Medidas = {
  cob: number
  cobInt: number
  cercaRuta: boolean
  sobreRuta: boolean
  sobrePunto: boolean
  pegado: boolean
}
export type Candidato = { x: number; y: number; d: number; medidas?: Medidas }
export const cumpleNivel = (n: NivelNombre, m: Medidas) =>
  (n.cobInt === undefined || m.cobInt >= n.cobInt) &&
  (n.cob === undefined || m.cob >= n.cob) &&
  !(n.sinCercaRuta && m.cercaRuta) &&
  !(n.sinRuta && m.sobreRuta) &&
  !(n.sinPunto && m.sobrePunto) &&
  !(n.sinPegado && m.pegado)

export type EtiquetaMunicipio = {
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

export function acomodarEtiquetasMunicipio(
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

export const esBiblioteca = (tipoLugar: string) =>
  tipoLugar.toLowerCase().includes('biblioteca') || tipoLugar.toLowerCase().includes('librería')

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
export const MARGEN_ENCUADRE_PX = 96
export const MARGEN_ENCUADRE_MINIMO_PX = 44
export const ZOOM_MAXIMO_ENCUADRE = 10.5
export const ZOOM_MAXIMO_SEPARACION = 12
export const AIRE_MINIMO_ENTRE_ICONOS_PX = 6
export const PASO_ZOOM_SEPARACION = 0.125
export function encuadreCircuito(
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
export const MARGEN_REGION_PX = 24
export const ZOOM_MAXIMO_REGION = 8
export function encuadreRegion(
  map: L.Map,
  bounds: L.LatLngBounds
): { center: L.LatLng; zoom: number } {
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
export function puntoEnRuta(puntos: [number, number][], fraccion: number): [number, number] {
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
export const alPulsarEnterOEspacio = (accion: () => void) => (e: L.LeafletKeyboardEvent) => {
  if (e.originalEvent.key === 'Enter' || e.originalEvent.key === ' ') {
    e.originalEvent.preventDefault()
    accion()
  }
}

// Nombre de cada ruta en el mapa de la región: el nombre del circuito en una etiqueta
// unida a la línea. Se prueban varios puntos de la ruta, los cuatro lados y tres
// distancias (las lejanas llevan una línea guía hasta la ruta); gana la posición que no
// tape otra etiqueta, un control del mapa ni otras rutas, y lo más pegada a su línea.
export type LadoEtiquetaRuta = 'right' | 'left' | 'top' | 'bottom'
export type PosicionEtiquetaRuta = { ancla: number; lado: LadoEtiquetaRuta; aire: number }
export const LADOS_ETIQUETA_RUTA: LadoEtiquetaRuta[] = ['right', 'left', 'top', 'bottom']
// Fracción del recorrido donde puede nacer la etiqueta (0.5 = el medio de la ruta).
export const FRACCIONES_ANCLA_RUTA = [0.5, 0.3, 0.7]
// Distancia (px) de la etiqueta a su punto de la ruta; más de la primera lleva línea guía.
export const AIRES_ETIQUETA_RUTA_PX = [8, 34, 64]
export const MARGEN_ENTRE_ETIQUETAS_RUTA_PX = 6
// El nombre del circuito ("Circuito de Lecturas del Bajo Sinú") es largo: se parte en
// dos líneas por la palabra más cercana a la mitad.
export function partirNombreRuta(nombre: string): string[] {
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
export const anchoEtiquetaRuta = (lineas: string[]) =>
  Math.ceil(Math.max(...lineas.map(l => l.length)) * 6.3) + 24
export const altoEtiquetaRuta = (lineas: string[]) => lineas.length * 13 + 11
export function rectaEtiquetaRuta(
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
export type EntornoEtiquetasRuta = { vista: Recta; obstaculos: Recta[]; rutas: Punto[][] }
export function elegirPosicionesEtiquetasRuta(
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
export const iconosEtiquetaRuta = new Map<string, L.DivIcon>()
export function iconoEtiquetaRuta(
  lineas: string[],
  lado: LadoEtiquetaRuta,
  aire: number,
  color: string
): L.DivIcon {
  const clave = `${lado}|${aire}|${color}|${lineas.join('|')}`
  let icono = iconosEtiquetaRuta.get(clave)
  if (!icono) {
    const lejos = aire > AIRES_ETIQUETA_RUTA_PX[0] ? ' mcirc__etiqueta-ruta--lejos' : ''
    icono = L.divIcon({
      html: `<span class="mcirc__etiqueta-ruta mcirc__etiqueta-ruta--${lado}${lejos}" style="--aire:${aire}px;--etiqueta-color:${color}">${lineas.map(escaparHtml).join('<br>')}</span>`,
      className: 'mcirc__etiqueta-ruta-ancla',
      iconSize: [0, 0],
      iconAnchor: [0, 0],
    })
    iconosEtiquetaRuta.set(clave, icono)
  }
  return icono
}

// Departamentos de la región elegida: sombreado suave y contorno del color de
// la selección. Las rutas usan por separado el color de cada circuito.
export function estiloRegionMarcada(color: string): L.PathOptions {
  return {
    color,
    weight: 2,
    opacity: 0.7,
    lineJoin: 'round',
    fillColor: color,
    fillOpacity: 0.1,
  }
}

export const PAN_SVG = `<svg viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='1.8' stroke-linecap='round' stroke-linejoin='round'><path d='M7 11.5V7a2 2 0 0 1 4 0m0 0v4m0-4a2 2 0 0 1 4 0v1m0 0a2 2 0 0 1 4 0v5a7 7 0 0 1-7 7h-1a7 7 0 0 1-5.35-2.5L4 17.5a2 2 0 0 1 3-2.5'/></svg>`

export function seedFromId(id: string): number {
  let h = 0
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0
  return h
}

export function radioForEntity(e: EntidadCultural): number {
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

export function createNodoIcon(e: EntidadCultural): L.DivIcon {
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
