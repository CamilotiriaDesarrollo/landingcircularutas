// Piezas del mapa de circulación que NO dependen de Leaflet: tipos de datos,
// colores de cada familia de circuito y el cálculo de totales de una ruta.
// Vivían en `mapa-circulacion.logica.ts`, que importa Leaflet al cargarse;
// se separaron para que la versión de teléfono las use sin arrastrar el mapa.
// `mapa-circulacion.logica.ts` las reexporta con los mismos nombres, así que
// el código de escritorio no cambió sus imports.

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

// Total que se muestra de una ruta: la suma de sus tramos tal como se ven listados
// (km con un decimal, minutos enteros), para que las cuentas cuadren a simple vista --
// el total crudo de OSRM puede diferir en 0,1 km o 1 min solo por redondeo.
export function totalesDeRuta(
  ruta: Pick<RutaLinea, 'tramos' | 'distancia_km' | 'duracion_min'> | null
): { km: number; min: number } | null {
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
