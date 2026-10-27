/**
 * El resto de capas del mapa, en Leaflet imperativo: equivalen a
 * `CircuitosLayer`, `RutasLineasLayer`, `RegionLayer`, `MapController`,
 * `CircuitoZoomController`, `PanController` y `PanButton` de React.
 */
import * as L from 'leaflet'
import type { Feature, FeatureCollection } from 'geojson'
import type { CircuitoPropuesto } from '@/data/circuitosPropuestos'
import {
  CIRCUITO_CONFIG,
  CIRCUITO_PATH_OPTIONS,
  COLOMBIA_BOUNDS,
  CONTROLES_MAPA_APROX,
  DEFAULT_CIRCUITO_PATH,
  FRACCIONES_ANCLA_RUTA,
  PAN_SVG,
  RUTA_LINE_OPTIONS,
  RUTA_LINE_SIN_VIA,
  alPulsarEnterOEspacio,
  elegirPosicionesEtiquetasRuta,
  encuadreCircuito,
  encuadreRegion,
  escaparHtml,
  estiloRegionMarcada,
  iconoEtiquetaRuta,
  partirNombreRuta,
  puntoEnRuta,
  totalesDeRuta,
  type EspacioCircuito,
  type RutaLinea,
} from './mapa-circulacion.logica'

/** Puntos de todos los espacios del tipo activo (`CircuitosLayer`). */
export class CapaCircuitosPuntos {
  private capa: L.LayerGroup | null = null

  constructor(private readonly map: L.Map) {}

  actualizar(circuitos: EspacioCircuito[] | null): void {
    this.capa?.remove()
    this.capa = null
    if (!circuitos || circuitos.length === 0) return

    const grupo = L.layerGroup()
    for (const c of circuitos) {
      const etiqueta = CIRCUITO_CONFIG[c.circuito]?.label ?? c.circuito
      L.circleMarker([c.lat, c.lng], {
        radius: 4,
        ...(CIRCUITO_PATH_OPTIONS[c.circuito] ?? DEFAULT_CIRCUITO_PATH),
      })
        .bindTooltip(
          `<strong>${escaparHtml(c.nombre)}</strong><br>` +
            `${escaparHtml(etiqueta)} · ${escaparHtml(c.municipio)} (${escaparHtml(c.region)})<br>` +
            escaparHtml(c.ruta_detalle),
          { direction: 'top', offset: L.point(0, -4) }
        )
        .addTo(grupo)
    }
    this.capa = grupo.addTo(this.map)
  }

  destruir(): void {
    this.capa?.remove()
    this.capa = null
  }
}

/** Rutas de fondo de los demás circuitos (`RutasLineasLayer`). */
export class CapaRutasFondo {
  private capa: L.LayerGroup | null = null

  constructor(private readonly map: L.Map) {}

  actualizar(rutas: RutaLinea[] | null): void {
    this.capa?.remove()
    this.capa = null
    if (!rutas || rutas.length === 0) return

    const grupo = L.layerGroup()
    for (const r of rutas) {
      const esReal = r.geometria_fuente === 'osrm (red OpenStreetMap)'
      const opciones = esReal
        ? (RUTA_LINE_OPTIONS[r.circuito] ?? {
            color: '#999',
            weight: 2.5,
            opacity: 0.75,
            dashArray: '8 6',
          })
        : RUTA_LINE_SIN_VIA
      L.polyline(r.puntos, opciones)
        .bindTooltip(this.tooltip(r, esReal), { sticky: true })
        .addTo(grupo)
    }
    this.capa = grupo.addTo(this.map)
  }

  private tooltip(r: RutaLinea, esReal: boolean): string {
    const etiqueta = CIRCUITO_CONFIG[r.circuito]?.label ?? r.circuito
    let html =
      `<strong>${escaparHtml(etiqueta)}</strong> · ${escaparHtml(r.region)}<br>` +
      escaparHtml(r.paradas.join(' → '))

    if (esReal && r.distancia_km != null && r.duracion_min != null) {
      html += `<br>${r.distancia_km} km · ${Math.round(r.duracion_min)} min en carro`
    }
    if (esReal && r.tramos && r.tramos.length > 0) {
      const filas = r.tramos
        .map(
          t =>
            `<tr><td>${escaparHtml(t.origen)} → ${escaparHtml(t.destino)}</td>` +
            `<td>${t.distancia_km} km</td><td>${escaparHtml(t.tipo_via)}</td></tr>`
        )
        .join('')
      html += `<table class="mcirc__ruta-tramos"><tbody>${filas}</tbody></table>`
    }
    if (!esReal) {
      html +=
        '<br><em>Sin conexión vial detectada (acceso fluvial/aéreo) — línea recta aproximada</em>'
    }
    if (r.orden_completo === false) {
      html += '<br><em>Orden aproximado — no todas las paradas se identificaron en el texto</em>'
    }
    return html
  }

  destruir(): void {
    this.capa?.remove()
    this.capa = null
  }
}

export interface EntradaRegion {
  circuitos: CircuitoPropuesto[]
  /** Ruta real (por id de circuito) de cada circuito de la región que la tenga. */
  rutas: Map<string, RutaLinea>
  /** Departamentos de la región (polígonos), o null si aún no cargan. */
  departamentos: FeatureCollection | null
  /** Color de la región seleccionada. Cada ruta usa el color de su circuito. */
  color: string
}

interface CircuitoConRuta {
  circuito: CircuitoPropuesto
  color: string
  ruta: RutaLinea
  lineas: string[]
  anclas: [number, number][]
  visible: L.Polyline
}

/** Vista de región: departamentos marcados y solo las rutas de sus circuitos. */
export class CapaRegion {
  private depts: L.GeoJSON | null = null
  private grupo: L.LayerGroup | null = null
  private etiquetas: L.Marker[] = []
  private conRuta: CircuitoConRuta[] = []
  private entrada: EntradaRegion | null = null
  private resaltado: string | null = null

  private readonly alMover = () => this.recolocarEtiquetas()

  constructor(
    private readonly map: L.Map,
    private readonly alElegirCircuito: (c: CircuitoPropuesto) => void
  ) {
    // El lado de cada etiqueta depende de la vista.
    this.map.on('moveend', this.alMover)
  }

  destruir(): void {
    this.map.off('moveend', this.alMover)
    this.limpiar()
  }

  private limpiar(): void {
    this.depts?.remove()
    this.depts = null
    this.grupo?.remove()
    this.grupo = null
    this.etiquetas.forEach(e => e.remove())
    this.etiquetas = []
    this.conRuta = []
  }

  actualizar(entrada: EntradaRegion | null): void {
    this.limpiar()
    this.entrada = entrada
    if (!entrada) return

    if (entrada.departamentos && entrada.departamentos.features.length > 0) {
      const estilo = estiloRegionMarcada(entrada.color)
      this.depts = L.geoJSON(entrada.departamentos, {
        interactive: false,
        style: () => estilo,
      }).addTo(this.map)
    }

    const grupo = L.layerGroup()
    for (const circuito of entrada.circuitos) {
      const ruta = entrada.rutas.get(circuito.id)
      if (!ruta || ruta.puntos.length < 2) continue
      const colorCircuito = CIRCUITO_CONFIG[circuito.tipoCircuito]?.color ?? entrada.color

      // La línea que se ve: punteada, como el resto de rutas del mapa.
      const visible = L.polyline(ruta.puntos, {
        color: colorCircuito,
        weight: 2.6,
        opacity: 0.85,
        dashArray: '8 6',
        lineCap: 'round',
        lineJoin: 'round',
        interactive: false,
      }).addTo(grupo)

      // Zona sensible, invisible y más ancha: una línea de 2-3 px es difícil
      // de tocar.
      const sensible = L.polyline(ruta.puntos, {
        color: colorCircuito,
        weight: 16,
        opacity: 0,
      }).addTo(grupo)
      sensible.bindTooltip(this.tooltipRuta(circuito, ruta), { sticky: true })
      sensible.on('mouseover', () => this.resaltar(circuito.id))
      sensible.on('mouseout', () => this.resaltar(null))
      sensible.on('click', () => this.alElegirCircuito(circuito))

      this.conRuta.push({
        circuito,
        color: colorCircuito,
        ruta,
        lineas: partirNombreRuta(circuito.nombre),
        anclas: FRACCIONES_ANCLA_RUTA.map(f => puntoEnRuta(ruta.puntos, f)),
        visible,
      })
    }
    this.grupo = grupo.addTo(this.map)
    this.recolocarEtiquetas()
  }

  private tooltipRuta(circuito: CircuitoPropuesto, ruta: RutaLinea): string {
    const totales = totalesDeRuta(ruta)
    let html =
      `<strong>${escaparHtml(circuito.nombre)}</strong><br>` + escaparHtml(circuito.recorridoTexto)
    if (totales) html += `<br>${totales.km} km · ${totales.min} min en carro`
    html += '<br><em>Toca para ver el circuito</em>'
    return html
  }

  private resaltar(id: string | null): void {
    if (this.resaltado === id) return
    this.resaltado = id
    for (const x of this.conRuta) {
      const activo = x.circuito.id === id
      x.visible.setStyle({ weight: activo ? 4 : 2.6, opacity: activo ? 1 : 0.85 })
    }
  }

  private recolocarEtiquetas(): void {
    const entrada = this.entrada
    if (!entrada || this.conRuta.length === 0) return

    this.etiquetas.forEach(e => e.remove())
    this.etiquetas = []

    const enPantalla = (p: [number, number]) => this.map.latLngToContainerPoint(p)
    const tam = this.map.getSize()
    const posiciones = elegirPosicionesEtiquetasRuta(
      this.conRuta.map(x => ({ lineas: x.lineas, anclas: x.anclas.map(enPantalla) })),
      {
        vista: [4, 4, tam.x - 8, tam.y - 8],
        obstaculos: [CONTROLES_MAPA_APROX],
        rutas: this.conRuta.map(x => x.ruta.puntos.map(enPantalla)),
      }
    )

    this.conRuta.forEach((x, i) => {
      const posicion = posiciones[i]
      if (!posicion) return
      const abrir = () => this.alElegirCircuito(x.circuito)
      const marcador = L.marker(x.anclas[posicion.ancla], {
        icon: iconoEtiquetaRuta(x.lineas, posicion.lado, posicion.aire, x.color),
        title: `Ver ${x.circuito.nombre}`,
      }).addTo(this.map)
      marcador.on('click', abrir)
      marcador.on('keypress', alPulsarEnterOEspacio(abrir))
      marcador.on('mouseover', () => this.resaltar(x.circuito.id))
      marcador.on('mouseout', () => this.resaltar(null))
      this.etiquetas.push(marcador)
    })
  }
}

/** Contornos de departamento (`<GeoJSON>` del mapa general). */
export class CapaDepartamentos {
  private capa: L.GeoJSON | null = null

  constructor(private readonly map: L.Map) {}

  actualizar(datos: FeatureCollection | null, estilo: (f?: Feature) => L.PathOptions): void {
    this.capa?.remove()
    this.capa = null
    if (!datos) return
    this.capa = L.geoJSON(datos, { style: estilo, interactive: false }).addTo(this.map)
  }

  destruir(): void {
    this.capa?.remove()
    this.capa = null
  }
}

/** Encuadre automático: circuito > región > país (`CircuitoZoomController`). */
export function encuadrar(
  map: L.Map,
  circuito: CircuitoPropuesto | null,
  region: L.LatLngBounds | null
): void {
  if (circuito) {
    const { center, zoom } = encuadreCircuito(map, circuito)
    map.flyTo(center, zoom, { duration: 1 })
  } else if (region) {
    const { center, zoom } = encuadreRegion(map, region)
    map.flyTo(center, zoom, { duration: 1 })
  } else {
    map.flyToBounds(COLOMBIA_BOUNDS, { padding: [10, 10], duration: 0.8 })
  }
}

/** Botón de movimiento libre, como control de Leaflet (`PanButton`). */
export class ControlPan {
  private readonly control: L.Control
  private boton: HTMLButtonElement | null = null

  constructor(map: L.Map, alAlternar: () => void) {
    this.control = new L.Control({ position: 'topleft' })
    this.control.onAdd = (): HTMLElement => {
      const wrap = L.DomUtil.create('div')
      const btn = L.DomUtil.create('button', 'mcirc__pan-ctrl-btn', wrap) as HTMLButtonElement
      btn.type = 'button'
      btn.title = 'Activar movimiento libre'
      btn.innerHTML = PAN_SVG
      this.boton = btn
      L.DomEvent.on(btn, 'click', e => {
        L.DomEvent.stopPropagation(e)
        alAlternar()
      })
      return wrap
    }
    this.control.addTo(map)
  }

  sincronizar(panMode: boolean): void {
    if (!this.boton) return
    this.boton.classList.toggle('mcirc__pan-ctrl-btn--active', panMode)
    this.boton.title = panMode ? 'Desactivar movimiento' : 'Activar movimiento libre'
  }

  destruir(): void {
    this.control.remove()
    this.boton = null
  }
}
