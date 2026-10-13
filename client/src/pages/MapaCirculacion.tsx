import { useState, useMemo, useEffect, useCallback, useRef, memo } from 'react'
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
  TODOS_DEPARTAMENTOS,
  type TipoEntidad,
  type EntidadCultural,
} from '@/data/nodosCulturales'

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

const CAPAS: { id: CapaActiva; label: string }[] = [
  { id: 'general', label: 'General' },
  { id: 'nodo', label: 'Nodos culturales' },
  { id: 'infraestructura', label: 'Infraestructura' },
  { id: 'evento', label: 'Eventos activos' },
  { id: 'espacio_comunitario', label: 'Espacios comunitarios' },
]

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

// colorOscuro: variante oscura para fondos grandes (la tarjeta "morada" del
// panel) -- el color base (vivo) no funciona bien como fondo de bloque
// entero, solo como acento (pills, bordes, texto).
const CIRCUITO_CONFIG: Record<string, { color: string; colorOscuro: string; label: string }> = {
  'Circuito Patrimonio': { color: '#B45309', colorOscuro: '#451a03', label: 'Patrimonio' },
  'Circuito Libro': { color: '#0EA5E9', colorOscuro: '#082f49', label: 'Libro' },
  'Circuito Sonoro': { color: '#DB2777', colorOscuro: '#500724', label: 'Sonoro' },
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
// Primer ejemplo (único, a propósito) para validar el patrón de interacción
// antes de generalizarlo: seleccionar un circuito propuesto resalta sus
// municipios (polígono REAL del DANE, no una aproximación) y marca su nodo
// principal. La ruta en línea es aparte (toggle "Rutas"), no depende de esto.
interface MunicipioDeCircuito {
  divipola: number
  nombre: string
  lat: number
  lng: number
}

interface CircuitoPropuesto {
  id: string
  // Clave de CIRCUITO_CONFIG -- de ahí sale el color que tiñe el panel
  // izquierdo cuando este circuito está seleccionado (y el de sus íconos,
  // banderines, etc.). "Lecturas" cae bajo "Circuito Libro".
  tipoCircuito: string
  region: string
  subregion: string
  nombre: string
  nodoPrincipalDivipola: number
  recorridoTexto: string
  municipios: MunicipioDeCircuito[]
  libreriaIndependiente: string
  libreriaCargada: boolean
}

// Coordenadas de nodo = una biblioteca real de cada municipio (ya en nuestros
// datos), no un centroide calculado -- ancla el marcador a un punto real.
const CIRCUITOS_PROPUESTOS: CircuitoPropuesto[] = [
  {
    id: 'bajo-sinu-lecturas',
    tipoCircuito: 'Circuito Libro',
    region: 'Caribe',
    subregion: 'Bajo Sinú',
    nombre: 'Circuito de Lecturas del Bajo Sinú',
    nodoPrincipalDivipola: 23417,
    recorridoTexto: 'Lorica - San Pelayo - Cereté - Ciénaga de Oro',
    municipios: [
      { divipola: 23417, nombre: 'Lorica', lat: 9.232275, lng: -75.824783 },
      { divipola: 23686, nombre: 'San Pelayo', lat: 8.954543, lng: -75.837639 },
      { divipola: 23162, nombre: 'Cereté', lat: 8.952971, lng: -75.742874 },
      { divipola: 23189, nombre: 'Ciénaga de Oro', lat: 8.876424, lng: -75.62204 },
    ],
    libreriaIndependiente: 'Cereté / Montería, como apoyo',
    libreriaCargada: false,
  },
]

const CIRCUITO_PROPUESTO_COLOR = CIRCUITO_CONFIG['Circuito Libro'].color

// Nodo principal: punto con anillo alrededor (como un "centro" en el mapa).
// Paradas: insignia circular con un libro adentro (circuitos de lectura/libro).
// El nodo principal lleva un tono de azul más oscuro y propio -- con tantas
// cosas ancladas en ese mismo punto (ícono, su propia tarjeta, a veces su
// biblioteca), necesita distinguirse a simple vista del resto.
const NODO_PRINCIPAL_COLOR = '#0369A1'
function construirIconoNodo(principal: boolean): L.DivIcon {
  const color = principal ? NODO_PRINCIPAL_COLOR : CIRCUITO_PROPUESTO_COLOR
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
const ICONO_NODO_PRINCIPAL = construirIconoNodo(true)
const ICONO_NODO_SECUNDARIO = construirIconoNodo(false)

// "BIBLIOTECA PÚBLICA MUNICIPAL FRANCISCO PRADO VILLANUEVA" -> "Francisco
// Prado Villanueva" -- el tipo ya lo dice el ícono (libro), sobra repetirlo
// en un banderín chiquito.
function formatearNombreBiblioteca(nombreOriginal: string): string {
  const sinPrefijo = nombreOriginal
    .replace(/^BIBLIOTECA\s+P[ÚU]BLICA\s+MUNICIPAL\s+/i, '')
    .replace(/^BIBLIOTECA\s+P[ÚU]BLICA\s+/i, '')
    .replace(/^BIBLIOTECA\s+MUNICIPAL\s+/i, '')
    .trim()
  const base = sinPrefijo.length > 0 ? sinPrefijo : nombreOriginal
  return base
    .toLowerCase()
    .split(' ')
    .map(w => (w.length > 0 ? w[0].toUpperCase() + w.slice(1) : w))
    .join(' ')
}

// Cuánto se "aleja" la tarjeta de su municipio, en píxeles de pantalla fijos
// -- no en grados geográficos. El punto de anclaje sigue siendo real (el
// propio municipio), pero el desplazamiento y la "colita" que lo conecta con
// la tarjeta son contenido de la tarjeta misma (texto/CSS), no una capa
// geográfica aparte: no cambian de tamaño con el zoom ni necesitan su propio
// cálculo de grados-por-pixel.
const BANDERIN_RADIO_PX = 115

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

const CircuitoPropuestoLayer = memo(function CircuitoPropuestoLayer({
  circuito,
  poligonos,
  espacios,
  rutaReal,
  mostrarRuta,
  segmentoResaltado,
}: {
  circuito: CircuitoPropuesto
  espacios: EspacioCircuito[]
  poligonos: FeatureCollection | null
  rutaReal: RutaLinea | null
  mostrarRuta: boolean
  segmentoResaltado: [number, number][] | null
}) {
  const map = useMap()
  // Al elegir un tramo desde la tabla, acerca el mapa a ESE tramo -- "para
  // conocer la ruta" pide verlo de cerca, no solo marcarlo mientras se ve
  // todo el circuito de lejos.
  useEffect(() => {
    if (!segmentoResaltado || segmentoResaltado.length < 2) return
    const bounds = L.latLngBounds(segmentoResaltado)
    map.flyToBounds(bounds, { padding: [80, 80], maxZoom: 13, duration: 0.8 })
  }, [segmentoResaltado, map])
  // Renderer SVG propio: el mapa usa preferCanvas, y el contorno de
  // departamento (misma capa canvas) le roba el click/hover a estos polígonos
  // porque un <canvas> es un bloque opaco para eventos en TODA su área, no
  // solo donde pinta algo. Un <path> SVG solo capta eventos sobre su propia
  // forma, así que el resto del mapa (fuera de estos 4 municipios) no se ve
  // afectado y el polígono de encima (en DOM, montado después) gana el hit.
  const svgRenderer = useMemo(() => L.svg(), [])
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
            color: CIRCUITO_PROPUESTO_COLOR,
            weight: 1.5,
            opacity: 0.6,
            fillColor: CIRCUITO_PROPUESTO_COLOR,
            fillOpacity: 0.07,
          }}
          onEachFeature={(feature, layer) => {
            const divipola = (feature.properties as { divipola?: number } | null)?.divipola
            const municipio = circuito.municipios.find(m => m.divipola === divipola)
            const nombre = municipio?.nombre ?? ''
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
      {/* Ruta real del circuito (OSRM): no aparece siempre -- lo que
          siempre importa es el circuito sombreado -- solo cuando se activa
          puntualmente desde la ficha. */}
      {/* Morado (no el azul del circuito) a propósito: todo lo demás en este
          mapa ya es azul (sombreado, íconos, el propio río de fondo) y una
          ruta azul se camuflaba por completo -- "resaltar" pide un color que
          de verdad contraste. Es el mismo morado de "activo/seleccionado"
          que ya usa el resto de la interfaz. */}
      {mostrarRuta && rutaReal && rutaReal.puntos.length > 1 && (
        <Polyline
          positions={rutaReal.puntos}
          pathOptions={{
            color: '#7C3AED',
            weight: 4,
            opacity: 0.9,
            dashArray: '10 8',
          }}
          interactive={false}
        />
      )}
      {/* Tramo elegido desde la tabla de la ficha: trazado real (el mismo
          OSRM recortado, no inventado) resaltado en ámbar sólido y más
          grueso encima de la ruta completa, para que se distinga de un
          vistazo cuál tramo es. */}
      {segmentoResaltado && segmentoResaltado.length > 1 && (
        <Polyline
          positions={segmentoResaltado}
          pathOptions={{
            color: '#F59E0B',
            weight: 6,
            opacity: 0.95,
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
            icon={esPrincipal ? ICONO_NODO_PRINCIPAL : ICONO_NODO_SECUNDARIO}
            eventHandlers={{
              click: () => map.flyTo([m.lat, m.lng], 13, { duration: 0.8 }),
            }}
          >
            {/* Pegada al punto (no alejada con colita como las bibliotecas),
                chiquita, y en negativo (fondo azul, texto blanco) respecto
                a la paleta blanca del resto de tarjetas -- sin ícono, solo
                el texto. */}
            {esPrincipal && (
              <Tooltip permanent direction="top" offset={[0, -3]} className="mcirc__etiqueta-nodo">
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
          seguimiento aparte. */}
      {circuito.municipios.map(m => {
        const biblioteca = espacios.find(e => e.divipola === m.divipola)
        if (!biblioteca) return null
        const { offset, colaLargoPx, colaAnguloDeg } = calcularBanderinPixeles(
          angulosBase.get(m.divipola) ?? 0
        )
        return (
          // Ancla geográfica real (el propio municipio) pero invisible: lo
          // único que "existe" en el mapa es el punto; el desplazamiento y
          // la colita que lo conecta con la tarjeta son contenido de la
          // tarjeta misma (CSS), no una línea ni un punto de destino aparte.
          <CircleMarker
            key={biblioteca.id}
            center={[m.lat, m.lng]}
            radius={1}
            interactive={false}
            pathOptions={{ opacity: 0, fillOpacity: 0 }}
          >
            <Tooltip
              permanent
              direction="center"
              offset={offset}
              className="mcirc__banderin-biblioteca"
            >
              <div className="mcirc__banderin-wrap">
                <span
                  className="mcirc__banderin-cola"
                  style={{ width: `${colaLargoPx}px`, transform: `rotate(${colaAnguloDeg}deg)` }}
                />
                <div className="mcirc__banderin-card">
                  <span className="mcirc__banderin-icono">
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
                  </span>
                  <span className="mcirc__banderin-texto">
                    <strong>{formatearNombreBiblioteca(biblioteca.nombre)}</strong>
                    <span className="mcirc__banderin-sub">
                      {biblioteca.tipo_lugar}
                      {biblioteca.descripcion ? ` · ${biblioteca.descripcion}` : ''}
                    </span>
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

function CircuitoZoomController({ circuito }: { circuito: CircuitoPropuesto | null }) {
  const map = useMap()

  useEffect(() => {
    if (!circuito) {
      map.flyToBounds(COLOMBIA_BOUNDS, { padding: [10, 10], duration: 0.8 })
      return
    }
    const lats = circuito.municipios.map(m => m.lat)
    const lngs = circuito.municipios.map(m => m.lng)
    const bounds = L.latLngBounds(
      [Math.min(...lats), Math.min(...lngs)],
      [Math.max(...lats), Math.max(...lngs)]
    )
    // Padding generoso: dentro de estos bounds también abren las tarjetas de
    // bibliotecas (línea guía + tarjeta hacia afuera de cada municipio), que
    // si no se quedan cortadas contra el borde del mapa en los puntos
    // extremos. Su alcance en pantalla es fijo (ver BANDERIN_RADIO_PX), así
    // que este padding también puede quedar fijo sin perseguir al zoom.
    const padding = L.point(200, 200)
    // flyToBounds por sí solo calcula el zoom que haga caber los bounds+
    // padding en LA VENTANA ACTUAL -- en una ventana baja/ancha (ej.
    // 1920x911) ese zoom "natural" sale más bajo que en una alta, y San
    // Pelayo/Cereté (~10km entre sí) terminan tan juntos en pantalla que sus
    // etiquetas chocan. Nunca baja de este piso, probado a que todo (nodos,
    // banderines) quepa sin solaparse, sea cual sea la ventana del usuario.
    const ZOOM_MINIMO = 10
    const ZOOM_MAXIMO = 11
    const zoomNatural = map.getBoundsZoom(bounds, false, padding)
    const zoom = Math.min(Math.max(zoomNatural, ZOOM_MINIMO), ZOOM_MAXIMO)
    map.flyTo(bounds.getCenter(), zoom, { duration: 1 })
  }, [circuito, map])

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
  const [capa, setCapa] = useState<CapaActiva>('general')
  const [vista, setVista] = useState<VistaActiva>('mapa')
  const [dept, setDept] = useState('Todos')
  const [rutasOn, setRutasOn] = useState(true)
  const [sel, setSel] = useState<EntidadCultural | null>(null)
  const [geoData, setGeoData] = useState<FeatureCollection | null>(null)
  const [panMode, setPanMode] = useState(false)
  // Categoría de circuito activa (Patrimonio/Libro/Sonoro) -- nivel más alto
  // que el circuito propuesto específico: filtra la lista de propuestos y
  // los puntos/rutas genéricos pintados en el mapa.
  const [tipoCircuitoActivo, setTipoCircuitoActivo] = useState<string | null>('Circuito Libro')
  const [mostrarCircuitos, setMostrarCircuitos] = useState(true)
  const [circuitos, setCircuitos] = useState<EspacioCircuito[]>([])
  const [circuitosEstado, setCircuitosEstado] = useState<'cargando' | 'ok' | 'error'>('cargando')
  const [rutasLineas, setRutasLineas] = useState<RutaLinea[]>([])
  const [mostrarRutas, setMostrarRutas] = useState(true)
  const [circuitoSeleccionado, setCircuitoSeleccionado] = useState<string | null>(
    CIRCUITOS_PROPUESTOS[0]?.id ?? null
  )
  // La ruta del circuito no se muestra siempre (eso ya se decidió antes: lo
  // que importa siempre es el circuito sombreado) -- esto es solo para
  // cuando el usuario la pide puntualmente desde la ficha.
  const [mostrarRutaCircuito, setMostrarRutaCircuito] = useState(false)
  // Qué tramo (Lorica→San Pelayo, etc.) está resaltado en el mapa -- índice
  // dentro de rutaCircuitoActivo.tramos, elegido desde la fila de la tabla.
  const [tramoSeleccionado, setTramoSeleccionado] = useState<number | null>(null)
  const [municipiosEjemplo, setMunicipiosEjemplo] = useState<FeatureCollection | null>(null)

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
        setCircuitosEstado('ok')
      })
      .catch(() => setCircuitosEstado('error'))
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
      .catch(() => {})
  }, [])

  useEffect(() => {
    fetch('/data/municipios_ejemplo_bajo_sinu.geojson')
      .then(r => (r.ok ? (r.json() as Promise<FeatureCollection>) : null))
      .then(fc => fc && setMunicipiosEjemplo(fc))
      .catch(() => {})
  }, [])

  // Si la categoría activa (tipoCircuitoActivo) no coincide con el circuito
  // específico seleccionado, se trata como si no hubiera nada activo --
  // evita mostrar la ficha/ruta de un circuito que el filtro de arriba
  // acaba de excluir, sin tener que limpiar circuitoSeleccionado a mano.
  const circuitoActivo = useMemo(() => {
    const encontrado = CIRCUITOS_PROPUESTOS.find(c => c.id === circuitoSeleccionado) ?? null
    if (encontrado && tipoCircuitoActivo && encontrado.tipoCircuito !== tipoCircuitoActivo) {
      return null
    }
    return encontrado
  }, [circuitoSeleccionado, tipoCircuitoActivo])
  const circuitosPropuestosFiltrados = useMemo(
    () =>
      tipoCircuitoActivo
        ? CIRCUITOS_PROPUESTOS.filter(c => c.tipoCircuito === tipoCircuitoActivo)
        : CIRCUITOS_PROPUESTOS,
    [tipoCircuitoActivo]
  )
  const circuitosFiltradosPorTipo = useMemo(
    () =>
      tipoCircuitoActivo ? circuitos.filter(c => c.circuito === tipoCircuitoActivo) : circuitos,
    [circuitos, tipoCircuitoActivo]
  )
  const rutasLineasFiltradas = useMemo(
    () =>
      tipoCircuitoActivo ? rutasLineas.filter(r => r.circuito === tipoCircuitoActivo) : rutasLineas,
    [rutasLineas, tipoCircuitoActivo]
  )
  // Tema del panel izquierdo: toma el color del TIPO de circuito activo
  // (Patrimonio/Libro/Sonoro), no un azul fijo -- responde a la categoría
  // elegida aunque todavía no haya un circuito propuesto específico activo.
  const tipoParaTema = circuitoActivo?.tipoCircuito ?? tipoCircuitoActivo
  const temaCircuitoActivo = mostrarCircuitos && tipoParaTema ? CIRCUITO_CONFIG[tipoParaTema] : null
  const estiloSidebar = temaCircuitoActivo
    ? ({
        '--circuito-color': temaCircuitoActivo.color,
        '--circuito-color-oscuro': temaCircuitoActivo.colorOscuro,
      } as React.CSSProperties)
    : undefined
  // Ruta real (OSRM) que corresponde al circuito propuesto activo, si existe
  // en el dataset de rutas -- trae distancia/duración/tramos reales en vez
  // del texto plano de recorridoTexto.
  const rutaCircuitoActivo = useMemo(
    () =>
      circuitoActivo
        ? (rutasLineas.find(r => r.ruta === circuitoActivo.recorridoTexto) ?? null)
        : null,
    [circuitoActivo, rutasLineas]
  )
  // Recorta de la ruta real completa solo el tramo elegido en la tabla,
  // buscando el punto más cercano a cada parada -- mismo trazado real
  // (OSRM), solo que acotado a ese tramo.
  const segmentoTramoSeleccionado = useMemo((): [number, number][] | null => {
    if (tramoSeleccionado === null || !rutaCircuitoActivo || !circuitoActivo) return null
    const tramo = rutaCircuitoActivo.tramos?.[tramoSeleccionado]
    if (!tramo) return null
    const origen = circuitoActivo.municipios.find(m => m.nombre === tramo.origen)
    const destino = circuitoActivo.municipios.find(m => m.nombre === tramo.destino)
    if (!origen || !destino) return null
    const puntos = rutaCircuitoActivo.puntos
    const iOrigen = indicePuntoMasCercano(puntos, origen.lat, origen.lng)
    const iDestino = indicePuntoMasCercano(puntos, destino.lat, destino.lng)
    const [desde, hasta] = iOrigen <= iDestino ? [iOrigen, iDestino] : [iDestino, iOrigen]
    return puntos.slice(desde, hasta + 1)
  }, [tramoSeleccionado, rutaCircuitoActivo, circuitoActivo])
  // Espacios reales (bibliotecas, etc.) que ya tenemos en el dataset de 2764
  // puntos para los municipios de este circuito -- no inventa nada, solo
  // cruza por divipola lo que ya está cargado.
  const espaciosCircuitoActivo = useMemo(() => {
    if (!circuitoActivo) return []
    const divipolas = new Set(circuitoActivo.municipios.map(m => m.divipola))
    const todos = circuitos.filter(e => divipolas.has(e.divipola))
    // Un solo espacio por municipio -- el de la ruta, no todos los que haya
    // en el pueblo. Si hay varios, la biblioteca MUNICIPAL (la oficial del
    // pueblo) gana sobre una rural/de corregimiento.
    const porMunicipio = new Map<number, EspacioCircuito>()
    for (const e of todos) {
      const actual = porMunicipio.get(e.divipola)
      if (!actual || (e.descripcion === 'MUNICIPAL' && actual.descripcion !== 'MUNICIPAL')) {
        porMunicipio.set(e.divipola, e)
      }
    }
    return Array.from(porMunicipio.values())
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

  // ── Conteos por categoría ──────────────────────────────────────
  const conteos = useMemo(() => {
    const acc: Record<TipoEntidad, number> = {
      nodo: 0,
      infraestructura: 0,
      evento: 0,
      espacio_comunitario: 0,
    }
    entidades.forEach(e => acc[e.tipo]++)
    return acc
  }, [])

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

  // ── Departamentos sin cobertura ────────────────────────────────
  const deptsCon = new Set(rankingDepts.map(r => r.dept))
  const vaciosDepts = TODOS_DEPARTAMENTOS.filter(d => !deptsCon.has(d))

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

  const cobertura = Math.round((deptsCon.size / TODOS_DEPARTAMENTOS.length) * 100)
  const totalVisible = entidadesFiltradas.length

  return (
    <div className="mcirc">
      {/* ══ TÍTULO + INDICADORES ═══════════════════════════════════ */}
      <div className="mcirc__header-top">
        <h2 className="mcirc__main-title">Mapa de circulación cultural</h2>
        <button
          type="button"
          className={`mcirc__circuitos-toggle${mostrarCircuitos ? ' mcirc__circuitos-toggle--active' : ''}`}
          onClick={() => setMostrarCircuitos(v => !v)}
          aria-pressed={mostrarCircuitos}
          title="Datos reales de Espacios_Capas_con_ruta.xlsx + tabla_circuitos.xlsx"
        >
          {mostrarCircuitos ? '✓ ' : ''}Circuitos reales (
          {circuitosEstado === 'error'
            ? 'error al cargar'
            : circuitosEstado === 'cargando'
              ? '…'
              : circuitos.length}
          )
        </button>
        {mostrarCircuitos && (
          <button
            type="button"
            className={`mcirc__circuitos-toggle${mostrarRutas ? ' mcirc__circuitos-toggle--active' : ''}`}
            onClick={() => setMostrarRutas(v => !v)}
            aria-pressed={mostrarRutas}
            title="Lineas de ruta — orden aproximado, coordenadas tomadas de produccion"
          >
            {mostrarRutas ? '✓ ' : ''}Rutas ({rutasLineas.length})
          </button>
        )}
      </div>
      <div className="mcirc__tabs">
        {CAPAS.map(c => {
          const cnt = c.id === 'general' ? entidades.length : conteos[c.id as TipoEntidad]
          return (
            <button
              key={c.id}
              className={`mcirc__tab${capa === c.id ? ' mcirc__tab--active' : ''}`}
              onClick={() => {
                setCapa(c.id)
                setSel(null)
              }}
            >
              <span className="mcirc__tab-count">{cnt}</span>
              <span className="mcirc__tab-label">{c.label.toUpperCase()}</span>
            </button>
          )
        })}
      </div>

      {/* ══ CUERPO PRINCIPAL ═══════════════════════════════════════ */}
      <div className="mcirc__body">
        {/* ── SIDEBAR ──────────────────────────────────────────── */}
        <aside className="mcirc__sidebar" style={estiloSidebar}>
          {/* Card 1: Morada — Mapa ecosistémico */}
          <div className="mcirc__card mcirc__card--purple">
            <h2 className="mcirc__sidebar-title">Circulación Cultural</h2>
            <p className="mcirc__sidebar-desc">
              Elige un tipo de circuito — Patrimonio, Libro o Sonoro — para explorar sus nodos,
              rutas y espacios en el mapa.
            </p>
          </div>

          {/* Circuitos propuestos — primer ejemplo del patron seleccionar -> resaltar */}
          {mostrarCircuitos && (
            <div className="mcirc__card mcirc__card--white mcirc__circuitos-propuestos">
              <span className="mcirc__sec-label">TIPO DE CIRCUITO</span>
              <div className="mcirc__tipo-tabs" role="tablist" aria-label="Tipo de circuito">
                {Object.entries(CIRCUITO_CONFIG).map(([key, cfg]) => (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={tipoCircuitoActivo === key}
                    className={`mcirc__tipo-tab${tipoCircuitoActivo === key ? ' mcirc__tipo-tab--active' : ''}`}
                    style={{ '--tipo-color': cfg.color } as React.CSSProperties}
                    onClick={() => setTipoCircuitoActivo(t => (t === key ? null : key))}
                  >
                    {cfg.label}
                  </button>
                ))}
              </div>
              <span className="mcirc__sec-label" style={{ marginTop: '10px' }}>
                CIRCUITOS PROPUESTOS
              </span>
              {circuitosPropuestosFiltrados.length > 0 ? (
                <ul className="mcirc__circuito-lista">
                  {circuitosPropuestosFiltrados.map(c => (
                    <li key={c.id}>
                      <button
                        type="button"
                        className={`mcirc__circuito-item${circuitoSeleccionado === c.id ? ' mcirc__circuito-item--active' : ''}`}
                        onClick={() => setCircuitoSeleccionado(sel => (sel === c.id ? null : c.id))}
                        aria-pressed={circuitoSeleccionado === c.id}
                      >
                        <span className="mcirc__circuito-item-region">
                          {c.region} · {c.subregion}
                        </span>
                        <span className="mcirc__circuito-item-nombre">{c.nombre}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mcirc__circuitos-vacio">
                  Aún no hay circuitos propuestos documentados de este tipo.
                </p>
              )}
            </div>
          )}

          {/* Capas: ya no vive detrás de una pestaña, siempre visible */}
          <div className="mcirc__card mcirc__card--white">
            <div className="mcirc__lectura-activa">
              <span className="mcirc__sec-label">LECTURA ACTIVA</span>
              <span className="mcirc__lectura-nombre">
                {dept === 'Todos' ? 'TERRITORIO Y FILTRO' : dept.toUpperCase()}
              </span>
            </div>
            <div className="mcirc__vista-bloque">
              <span className="mcirc__vista-right">Vista</span>
              <span className="mcirc__vista-nombre">
                {capa === 'general'
                  ? 'GENERAL'
                  : CAPAS.find(c => c.id === capa)?.label.toUpperCase()}
              </span>
            </div>
            <span className="mcirc__sec-label" style={{ marginTop: '6px' }}>
              CAPA ACTIVA
            </span>
            <div className="mcirc__capa-pills">
              {CAPAS.map(c => (
                <button
                  key={c.id}
                  className={`mcirc__capa-pill${capa === c.id ? ' mcirc__capa-pill--active' : ''}`}
                  onClick={() => setCapa(c.id)}
                >
                  {c.id === 'general' ? 'GENERAL' : c.label.split(' ')[0].toUpperCase()}
                </button>
              ))}
            </div>
            <label className="mcirc__filtro mcirc__filtro--rutas">
              <input
                type="checkbox"
                className="mcirc__filtro-check"
                checked={rutasOn}
                onChange={() => setRutasOn(v => !v)}
              />
              <span className="mcirc__filtro-dot mcirc__filtro-dot--line">
                <span />
              </span>
              <span className="mcirc__filtro-txt">Rutas de circulación</span>
              <span className="mcirc__filtro-cnt">{rutas.length}</span>
            </label>
          </div>

          {/* Territorio: filtro de macro región, también siempre visible */}
          <div className="mcirc__card mcirc__card--purple">
            <span className="mcirc__sec-label">MACRO REGIÓN</span>
            <select
              className="mcirc__dept-select"
              value={dept}
              onChange={e => {
                setDept(e.target.value)
                setSel(null)
              }}
            >
              <option value="Todos">NACIONAL</option>
              {[...new Set(entidades.map(e => e.departamento))].sort().map(d => (
                <option key={d} value={d}>
                  {d.toUpperCase()}
                </option>
              ))}
            </select>
            <span className="mcirc__sec-label" style={{ marginTop: '8px' }}>
              VACÍOS DE COBERTURA
            </span>
            <div className="mcirc__vacios-tags">
              {vaciosDepts.slice(0, 8).map(d => (
                <span key={d} className="mcirc__vacio-tag">
                  {d}
                </span>
              ))}
              {vaciosDepts.length > 8 && (
                <span className="mcirc__vacio-tag mcirc__vacio-tag--more">
                  +{vaciosDepts.length - 8} más
                </span>
              )}
            </div>
          </div>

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

        {/* ── CONTENIDO PRINCIPAL ──────────────────────────────── */}
        <div className="mcirc__main">
          <div className="mcirc__main-header">
            <div>
              <h2 className="mcirc__main-title">
                {dept === 'Todos' ? 'Circulación cultural en Colombia' : `Departamento: ${dept}`}
              </h2>
              <p className="mcirc__main-desc">
                {mostrarCircuitos
                  ? `Circuitos reales — Patrimonio, Libro y Sonoro · ${circuitos.length} espacios con ruta asignada`
                  : capa === 'general'
                    ? 'Lectura territorial integrada — nodos, infraestructura, eventos y espacios comunitarios.'
                    : `Vista filtrada: ${CAPAS.find(c => c.id === capa)?.label} · ${totalVisible} registros visibles`}
              </p>
            </div>
            <div className="mcirc__view-btns">
              <button
                className={`mcirc__view-btn${vista === 'mapa' ? ' mcirc__view-btn--active' : ''}`}
                onClick={() => setVista('mapa')}
                title="Vista mapa"
              >
                <IconMapa />
              </button>
              <button
                className={`mcirc__view-btn${vista === 'grafico' ? ' mcirc__view-btn--active' : ''}`}
                onClick={() => setVista('grafico')}
                title="Vista gráfico"
              >
                <IconGrafico />
              </button>
              <button
                className={`mcirc__view-btn${vista === 'tabla' ? ' mcirc__view-btn--active' : ''}`}
                onClick={() => setVista('tabla')}
                title="Vista tabla"
              >
                <IconTabla />
              </button>
            </div>
          </div>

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
                <CircuitoZoomController circuito={mostrarCircuitos ? circuitoActivo : null} />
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

                {mostrarCircuitos && mostrarRutas && (
                  <RutasLineasLayer rutas={rutasLineasFiltradas} />
                )}
                {mostrarCircuitos && circuitoActivo && (
                  <CircuitoPropuestoLayer
                    circuito={circuitoActivo}
                    poligonos={municipiosEjemplo}
                    espacios={espaciosCircuitoActivo}
                    rutaReal={rutaCircuitoActivo}
                    mostrarRuta={mostrarRutaCircuito}
                    segmentoResaltado={segmentoTramoSeleccionado}
                  />
                )}
                {mostrarCircuitos && <CircuitosLayer circuitos={circuitosFiltradosPorTipo} />}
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
        </div>

        {/* ── PANEL LECTURA RÁPIDA ──────────────────────────────── */}
        <aside className="mcirc__stats">
          {mostrarCircuitos && circuitoActivo && (
            <div className="mcirc__ficha-circuito">
              <span className="mcirc__sec-label">CIRCUITO SELECCIONADO</span>
              <strong className="mcirc__ficha-nombre">{circuitoActivo.nombre}</strong>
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
                <span>Recorrido{rutaCircuitoActivo ? ' real' : ' preliminar'}</span>
                <strong>{circuitoActivo.recorridoTexto}</strong>
              </div>
              {rutaCircuitoActivo ? (
                <div className="mcirc__ficha-fila">
                  <span>Distancia y tiempo en carro</span>
                  <strong>
                    {rutaCircuitoActivo.distancia_km} km ·{' '}
                    {Math.round(rutaCircuitoActivo.duracion_min ?? 0)} min
                  </strong>
                  <button
                    type="button"
                    className={`mcirc__ficha-ruta-toggle${
                      mostrarRutaCircuito ? ' mcirc__ficha-ruta-toggle--activo' : ''
                    }`}
                    onClick={() => setMostrarRutaCircuito(v => !v)}
                    aria-pressed={mostrarRutaCircuito}
                  >
                    {mostrarRutaCircuito
                      ? '✓ Ruta resaltada en el mapa'
                      : 'Resaltar ruta en el mapa'}
                  </button>
                  {rutaCircuitoActivo.tramos && rutaCircuitoActivo.tramos.length > 0 && (
                    <>
                      <span className="mcirc__ficha-tramos-ayuda">
                        Toca un tramo para resaltarlo en el mapa
                      </span>
                      <table className="mcirc__ruta-tramos mcirc__ruta-tramos--ficha">
                        <tbody>
                          {rutaCircuitoActivo.tramos.map((t, ti) => (
                            <tr
                              key={ti}
                              className={
                                tramoSeleccionado === ti ? 'mcirc__ruta-tramo--activo' : undefined
                              }
                              onClick={() => {
                                setTramoSeleccionado(sel => (sel === ti ? null : ti))
                                setMostrarRutaCircuito(true)
                              }}
                            >
                              <td>
                                {t.origen} → {t.destino}
                              </td>
                              <td>{t.distancia_km} km</td>
                              <td>{Math.round(t.duracion_min)} min</td>
                              <td>
                                {t.tipo_via}
                                {t.via_principal ? ` · ${t.via_principal}` : ''}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </>
                  )}
                </div>
              ) : (
                <p className="mcirc__ficha-nota">
                  Aún no hay ruta vial real calculada para este recorrido — se muestra el orden de
                  paradas únicamente.
                </p>
              )}
              <div className="mcirc__ficha-fila">
                <span>Librería independiente</span>
                <strong>{circuitoActivo.libreriaIndependiente}</strong>
              </div>
              {!circuitoActivo.libreriaCargada && (
                <p className="mcirc__ficha-nota">
                  Aún no está cargada como punto en los datos — falta vincularla.
                </p>
              )}
              <div className="mcirc__ficha-fila">
                <span>Espacios ya cargados en el circuito ({espaciosCircuitoActivo.length})</span>
                <ul className="mcirc__ficha-espacios">
                  {circuitoActivo.municipios.map(m => {
                    const deEsteMunicipio = espaciosCircuitoActivo.filter(
                      e => e.divipola === m.divipola
                    )
                    return (
                      <li key={m.divipola} className="mcirc__ficha-espacios-municipio">
                        <strong>{m.nombre}</strong>
                        {deEsteMunicipio.length === 0 ? (
                          <span className="mcirc__ficha-espacio-vacio">
                            Sin espacios registrados en el cruce de datos
                          </span>
                        ) : (
                          <ul>
                            {deEsteMunicipio.map(e => (
                              <li key={e.id}>
                                {e.nombre}
                                <em>
                                  {' '}
                                  ({e.tipo_lugar}
                                  {e.descripcion ? ` · ${e.descripcion}` : ''})
                                </em>
                                {e.direccion && <span> — {e.direccion}</span>}
                              </li>
                            ))}
                          </ul>
                        )}
                      </li>
                    )
                  })}
                </ul>
              </div>
            </div>
          )}

          {!(mostrarCircuitos && circuitoActivo) && (
            <>
              <div className="mcirc__lectura-rapida">
                <span className="mcirc__sec-label">LECTURA RÁPIDA</span>
                <strong className="mcirc__lr-titulo">
                  {dept === 'Todos' ? 'Estado nacional' : dept}
                </strong>

                <div className="mcirc__lr-cobertura">
                  <span className="mcirc__lr-pct">{cobertura}%</span>
                  <span className="mcirc__lr-lbl">cobertura</span>
                  <div className="mcirc__lr-bar">
                    <div className="mcirc__lr-bar-fill" style={{ width: `${cobertura}%` }} />
                  </div>
                  <span className="mcirc__lr-sub">
                    {deptsCon.size} de {TODOS_DEPARTAMENTOS.length} departamentos
                  </span>
                </div>
              </div>

              {(Object.keys(TIPO_CONFIG) as TipoEntidad[]).map(t => {
                const cnt =
                  dept === 'Todos'
                    ? conteos[t]
                    : entidades.filter(e => e.tipo === t && e.departamento === dept).length
                return (
                  <div key={t} className="mcirc__stat-card">
                    <span className="mcirc__stat-num">{cnt}</span>
                    <div className="mcirc__stat-meta">
                      <span
                        className="mcirc__stat-dot"
                        style={{ background: TIPO_CONFIG[t].color }}
                      />
                      <span className="mcirc__stat-label">{TIPO_CONFIG[t].label}</span>
                    </div>
                  </div>
                )
              })}

              <div className="mcirc__stat-card mcirc__stat-card--rutas">
                <span className="mcirc__stat-num">{rutasFiltradas.length}</span>
                <div className="mcirc__stat-meta">
                  <span className="mcirc__stat-dot" style={{ background: '#94a3b8' }} />
                  <span className="mcirc__stat-label">Rutas activas</span>
                </div>
              </div>

              <div className="mcirc__stat-total">
                <span className="mcirc__stat-total-num">{totalVisible}</span>
                <span className="mcirc__stat-total-lbl">registros visibles</span>
              </div>

              <div className="mcirc__stat-footer">
                Territorio: <strong>{dept === 'Todos' ? 'Nacional' : dept}</strong>
                <br />
                Capa: <strong>{CAPAS.find(c => c.id === capa)?.label}</strong>
              </div>
            </>
          )}
        </aside>
      </div>
    </div>
  )
}
