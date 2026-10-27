/**
 * Equivale a `CircuitoPropuestoLayer` de React, en Leaflet imperativo.
 *
 * react-leaflet montaba y desmontaba capas según el render; aquí la clase
 * guarda las capas y `actualizar()` las rehace cuando cambian las entradas.
 * Todo lo que calcula posiciones vive en `mapa-circulacion.logica.ts`, que se
 * copió verbatim del original.
 */
import * as L from 'leaflet'
import type { FeatureCollection } from 'geojson'
import type { CircuitoPropuesto } from '@/data/circuitosPropuestos'
import {
  CIRCUITO_CONFIG,
  CIRCUITO_PROPUESTO_COLOR,
  ICONOS_NODO_GENERICOS,
  ICONOS_NODO_POR_TIPO,
  OFFSET_ETIQUETA_NODO,
  TARJETA_BANDERIN_ALTO_PX,
  TARJETA_BANDERIN_ANCHO_PX,
  ZOOM_TARJETAS_BIBLIOTECA,
  CONTROLES_MAPA_APROX,
  acomodarEtiquetasMunicipio,
  calcularAnguloBase,
  calcularBanderinPixeles,
  elegirDireccionEtiquetaNodo,
  encuadreCircuito,
  esBiblioteca,
  escaparHtml,
  formatearNombreBiblioteca,
  separarAngulosCercanos,
  subtituloEspacio,
  type DireccionEtiqueta,
  type EspacioCircuito,
  type Recta,
  type RutaLinea,
} from './mapa-circulacion.logica'

/** Mismo SVG que `IconLibro` / `IconLugar` del original, como string para Leaflet. */
const SVG_LIBRO =
  '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="white" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/></svg>'
const SVG_LUGAR =
  '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="white" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s7-6.1 7-11.5A7 7 0 0 0 5 9.5C5 14.9 12 21 12 21Z"/><circle cx="12" cy="9.5" r="2.3"/></svg>'

export function svgEspacio(tipoLugar: string): string {
  return esBiblioteca(tipoLugar) ? SVG_LIBRO : SVG_LUGAR
}

export interface EntradaCircuito {
  circuito: CircuitoPropuesto
  poligonos: FeatureCollection | null
  espacios: EspacioCircuito[]
  rutaReal: RutaLinea | null
  mostrarRuta: boolean
  segmentoResaltado: [number, number][] | null
  espacioMarcado: string | null
  /** Posición de las demás bibliotecas que el mapa dibuja como puntitos: los
   *  nombres de municipio los esquivan. */
  puntosFondo: [number, number][]
}

export class CapaCircuitoPropuesto {
  // Renderer SVG propio: el mapa usa preferCanvas, y el contorno de
  // departamento (misma capa canvas) le roba el click/hover a estos polígonos
  // porque un <canvas> es un bloque opaco para eventos en TODA su área. Un
  // <path> SVG solo capta eventos sobre su propia forma.
  private readonly renderer = L.svg()

  private geojson: L.GeoJSON | null = null
  private ruta: L.Polyline | null = null
  private segmento: L.Polyline | null = null
  private marcadores: L.Marker[] = []
  private banderines: L.CircleMarker[] = []

  // Capas de polígono (una por municipio) y la posición original del nombre de
  // cada una, para poder volver a ella cuando el centroide queda libre.
  private readonly capasMunicipio = new Map<number, L.Polygon>()
  private readonly posicionesPorDefecto = new Map<number, L.LatLng>()

  private entrada: EntradaCircuito | null = null
  private haciaSegmento = false
  private ultimoSegmento: [number, number][] | null = null
  private direccionNodo: DireccionEtiqueta = 'top'
  private angulosBase = new Map<number, number>()

  private readonly alMover = () => this.recolocarTextos()

  constructor(private readonly map: L.Map) {
    // La colocación de los nombres depende de la vista, no solo del zoom.
    this.map.on('zoomend', this.alMover)
    this.map.on('moveend', this.alMover)
  }

  destruir(): void {
    this.map.off('zoomend', this.alMover)
    this.map.off('moveend', this.alMover)
    this.limpiarCapas()
    // Leaflet añade el renderer con el primer polígono y no lo quita solo:
    // sin esto quedaría un <svg> vacío (y sus listeners) por cada montaje.
    this.map.removeLayer(this.renderer)
  }

  actualizar(entrada: EntradaCircuito | null): void {
    if (!entrada) {
      this.limpiarCapas()
      this.entrada = null
      return
    }

    const cambioCircuito = this.entrada?.circuito.id !== entrada.circuito.id
    this.entrada = entrada

    if (cambioCircuito) {
      this.angulosBase = new Map<number, number>()
      for (const m of entrada.circuito.municipios) {
        this.angulosBase.set(m.divipola, calcularAnguloBase(m, entrada.circuito.municipios))
      }
      separarAngulosCercanos(entrada.circuito.municipios, this.angulosBase)
    }

    this.dibujarPoligonos()
    this.dibujarRuta()
    this.dibujarSegmento()
    this.dibujarNodos()
    this.dibujarBanderines()
    this.volarASegmentoSiCambio()
    this.recolocarTextos()
  }

  // ── geometría auxiliar ────────────────────────────────────────
  private get puntosRuta(): [number, number][] | null {
    const e = this.entrada
    return e && e.mostrarRuta && e.rutaReal && e.rutaReal.puntos.length > 1
      ? e.rutaReal.puntos
      : null
  }

  private colorFamilia(): string {
    const e = this.entrada!
    return CIRCUITO_CONFIG[e.circuito.tipoCircuito]?.color ?? CIRCUITO_PROPUESTO_COLOR
  }

  private limpiarCapas(): void {
    this.geojson?.remove()
    this.geojson = null
    this.ruta?.remove()
    this.ruta = null
    this.segmento?.remove()
    this.segmento = null
    this.marcadores.forEach(m => m.remove())
    this.marcadores = []
    this.banderines.forEach(b => b.remove())
    this.banderines = []
    this.capasMunicipio.clear()
    this.posicionesPorDefecto.clear()
  }

  // ── polígonos de municipio ────────────────────────────────────
  private dibujarPoligonos(): void {
    const e = this.entrada!
    this.geojson?.remove()
    this.geojson = null
    this.capasMunicipio.clear()

    if (!e.poligonos) return
    const divipolaSet = new Set(e.circuito.municipios.map(m => m.divipola))
    const features = e.poligonos.features.filter(f =>
      divipolaSet.has((f.properties as { divipola?: number } | null)?.divipola ?? -1)
    )
    if (features.length === 0) return

    const color = this.colorFamilia()
    this.geojson = L.geoJSON({ ...e.poligonos, features } as FeatureCollection, {
      // `renderer` es una opción válida de Leaflet (GeoJSON la reenvía a cada
      // capa hija en runtime) pero falta en el tipo GeoJSONOptions de
      // @types/leaflet -- de ahí el spread tipado en vez de la clave directa.
      ...({ renderer: this.renderer } as Record<string, unknown>),
      style: () => ({
        color,
        weight: 2,
        opacity: 0.6,
        lineCap: 'round',
        lineJoin: 'round',
        fillColor: color,
        fillOpacity: 0.07,
      }),
      onEachFeature: (feature, layer) => {
        const divipola = (feature.properties as { divipola?: number } | null)?.divipola
        const municipio = e.circuito.municipios.find(m => m.divipola === divipola)
        const nombre = municipio?.nombre ?? ''
        if (divipola !== undefined) {
          this.capasMunicipio.set(divipola, layer as L.Polygon)
          this.posicionesPorDefecto.delete(divipola)
        }
        layer.bindTooltip(nombre, {
          permanent: true,
          direction: 'center',
          className: 'mcirc__etiqueta-municipio',
        })
        layer.on('click', () => {
          // Ancla al punto de referencia del municipio (no a los bounds reales
          // del polígono, que en municipios grandes/costeros como Lorica puede
          // forzar un zoom hacia afuera en vez de adentro).
          if (municipio) this.map.flyTo([municipio.lat, municipio.lng], 13, { duration: 0.8 })
        })
      },
    }).addTo(this.map)
  }

  // ── ruta y tramo ──────────────────────────────────────────────
  private dibujarRuta(): void {
    this.ruta?.remove()
    this.ruta = null
    const puntos = this.puntosRuta
    if (!puntos) return
    // Color de la familia activa, fina y punteada, de un solo tono: es la
    // línea de fondo, no el protagonista. El tramo elegido es el que se nota.
    this.ruta = L.polyline(puntos, {
      color: this.colorFamilia(),
      weight: 2.6,
      opacity: 0.95,
      dashArray: '8 6',
      renderer: this.renderer,
      interactive: false,
    }).addTo(this.map)
    this.ruta.bringToFront()
  }

  private dibujarSegmento(): void {
    const e = this.entrada!
    this.segmento?.remove()
    this.segmento = null
    if (!e.segmentoResaltado || e.segmentoResaltado.length <= 1) return
    // Trazado real (el mismo OSRM recortado, no inventado) resaltado en verde
    // y más grueso encima de la ruta completa.
    this.segmento = L.polyline(e.segmentoResaltado, {
      color: '#16A34A',
      weight: 5,
      opacity: 0.95,
      dashArray: '4 5',
      renderer: this.renderer,
      interactive: false,
    }).addTo(this.map)
    this.segmento.bringToFront()
  }

  // ── nodos ─────────────────────────────────────────────────────
  private dibujarNodos(): void {
    const e = this.entrada!
    this.marcadores.forEach(m => m.remove())
    this.marcadores = []

    const iconos =
      ICONOS_NODO_POR_TIPO[e.circuito.tipoCircuito] ?? ICONOS_NODO_GENERICOS

    for (const m of e.circuito.municipios) {
      const esPrincipal = m.divipola === e.circuito.nodoPrincipalDivipola
      const marcador = L.marker([m.lat, m.lng], {
        title: `Acercar a ${m.nombre}`,
        icon: esPrincipal ? iconos.principal : iconos.secundario,
      }).addTo(this.map)

      marcador.on('click', () => {
        // Un segundo click sobre el MISMO nodo ya acercado vuelve a sacar la
        // vista (toggle). "Ya acercado" se mide en el mapa real, no en un
        // estado guardado: así sigue siendo cierto si el usuario alejó con los
        // botones +/- o llegó tocando el polígono.
        const centro = this.map.getSize().divideBy(2)
        const enfocado =
          this.map.getZoom() >= ZOOM_TARJETAS_BIBLIOTECA - 0.5 &&
          this.map.latLngToContainerPoint([m.lat, m.lng]).distanceTo(centro) < 80
        if (enfocado) {
          const { center, zoom } = encuadreCircuito(this.map, e.circuito)
          this.map.flyTo(center, zoom, { duration: 0.8 })
        } else {
          this.map.flyTo([m.lat, m.lng], ZOOM_TARJETAS_BIBLIOTECA, { duration: 0.8 })
        }
      })

      if (esPrincipal) {
        // Pegada al punto (no alejada con colita como las bibliotecas),
        // chiquita, y en negativo respecto a la paleta blanca del resto de
        // tarjetas -- sin ícono, solo el texto.
        marcador.bindTooltip(
          `<span class="mcirc__etiqueta-nodo-eyebrow">Nodo principal</span>${escaparHtml(m.nombre)}`,
          {
            permanent: true,
            direction: this.direccionNodo,
            offset: L.point(...OFFSET_ETIQUETA_NODO[this.direccionNodo]),
            className: 'mcirc__etiqueta-nodo',
          }
        )
      }
      this.marcadores.push(marcador)
    }
  }

  // ── banderines de biblioteca ──────────────────────────────────
  private dibujarBanderines(): void {
    const e = this.entrada!
    this.banderines.forEach(b => b.remove())
    this.banderines = []

    const zoom = this.map.getZoom()
    for (const m of e.circuito.municipios) {
      const biblioteca = e.espacios.find(x => x.id === m.espacioId)
      if (!biblioteca) continue
      const marcado = biblioteca.id === e.espacioMarcado
      // El espacio marcado desde la lista de la ficha se ve aunque el zoom
      // esté lejos -- "marcar" no debe exigir zoom.
      if (zoom < ZOOM_TARJETAS_BIBLIOTECA && !marcado) continue

      const { offset, colaLargoPx, colaAnguloDeg } = calcularBanderinPixeles(
        this.angulosBase.get(m.divipola) ?? 0
      )

      // Ancla geográfica real (el propio municipio) pero invisible: lo único
      // que "existe" en el mapa es el punto; el desplazamiento y la colita que
      // lo conecta con la tarjeta son contenido de la tarjeta misma (CSS).
      const ancla = L.circleMarker([m.lat, m.lng], {
        radius: 1,
        interactive: false,
        opacity: 0,
        fillOpacity: 0,
      }).addTo(this.map)

      const titulo = escaparHtml(
        formatearNombreBiblioteca(biblioteca.nombre, [
          biblioteca.municipio,
          biblioteca.departamento,
        ])
      )
      const sub = escaparHtml(subtituloEspacio(biblioteca))

      ancla.bindTooltip(
        `<div class="mcirc__banderin-wrap">` +
          `<span class="mcirc__banderin-cola" style="width:${colaLargoPx}px;transform:rotate(${colaAnguloDeg}deg)"></span>` +
          `<div class="mcirc__banderin-card">` +
          `<span class="mcirc__banderin-icono">${svgEspacio(biblioteca.tipo_lugar)}</span>` +
          `<span class="mcirc__banderin-texto"><strong>${titulo}</strong>` +
          `<span class="mcirc__banderin-sub">${sub}</span></span>` +
          `</div></div>`,
        {
          permanent: true,
          direction: 'center',
          offset: L.point(offset[0], offset[1]),
          className: `mcirc__banderin-biblioteca${marcado ? ' mcirc__banderin-biblioteca--marcado' : ''}`,
        }
      )
      this.banderines.push(ancla)
    }
  }

  // ── encuadre al elegir un tramo ───────────────────────────────
  private volarASegmentoSiCambio(): void {
    const e = this.entrada!
    const seg = e.segmentoResaltado
    if (seg === this.ultimoSegmento) return
    this.ultimoSegmento = seg

    // Al elegir un tramo desde la tabla, acerca el mapa a ESE tramo: "para
    // conocer la ruta" pide verlo de cerca. Al volver a tocarlo sale de nuevo
    // al encuadre del circuito completo -- mismo toggle que el click en un nodo.
    if (seg && seg.length >= 2) {
      this.haciaSegmento = true
      this.map.flyToBounds(L.latLngBounds(seg), {
        padding: [80, 80],
        maxZoom: 13,
        duration: 0.8,
      })
      return
    }
    if (this.haciaSegmento) {
      this.haciaSegmento = false
      const { center, zoom } = encuadreCircuito(this.map, e.circuito)
      this.map.flyTo(center, zoom, { duration: 0.8 })
    }
  }

  // ── colocación de textos ──────────────────────────────────────
  /**
   * Rehace la dirección de la etiqueta del nodo y la posición de los nombres
   * de municipio. Se llama al actualizar y en cada `zoomend`/`moveend`: la
   * posición en pantalla de marcadores, ruta y bordes cambia con la vista.
   */
  private recolocarTextos(): void {
    const e = this.entrada
    if (!e) return

    const enPantalla = (lat: number, lng: number) => this.map.latLngToContainerPoint([lat, lng])
    const puntosRuta = this.puntosRuta

    const nodo = e.circuito.municipios.find(m => m.divipola === e.circuito.nodoPrincipalDivipola)
    const direccion: DireccionEtiqueta = nodo
      ? elegirDireccionEtiquetaNodo(
          nodo.nombre,
          enPantalla(nodo.lat, nodo.lng),
          e.circuito.municipios
            .filter(m => m.divipola !== nodo.divipola)
            .map(m => enPantalla(m.lat, m.lng)),
          {
            vista: [4, 4, this.map.getSize().x - 8, this.map.getSize().y - 8],
            obstaculos: [CONTROLES_MAPA_APROX],
            ruta: puntosRuta && puntosRuta.map(([lat, lng]) => enPantalla(lat, lng)),
          }
        )
      : 'top'

    if (direccion !== this.direccionNodo) {
      this.direccionNodo = direccion
      // El tooltip lee dirección y offset solo al crearse: hay que rehacerlo.
      this.dibujarNodos()
    }

    // Tarjetas de biblioteca a la vista: con zoom >= ZOOM_TARJETAS_BIBLIOTECA,
    // o la del espacio marcado desde la lista a cualquier zoom.
    const zoom = this.map.getZoom()
    const tarjetas: Recta[] = e.circuito.municipios.flatMap(m => {
      const biblioteca = e.espacios.find(x => x.id === m.espacioId)
      if (!biblioteca) return []
      if (zoom < ZOOM_TARJETAS_BIBLIOTECA && biblioteca.id !== e.espacioMarcado) return []
      const { offset } = calcularBanderinPixeles(this.angulosBase.get(m.divipola) ?? 0)
      const p = enPantalla(m.lat, m.lng)
      return [
        [
          p.x + offset[0] - TARJETA_BANDERIN_ANCHO_PX / 2,
          p.y + offset[1] - TARJETA_BANDERIN_ALTO_PX / 2,
          TARJETA_BANDERIN_ANCHO_PX,
          TARJETA_BANDERIN_ALTO_PX,
        ] as Recta,
      ]
    })

    acomodarEtiquetasMunicipio(
      this.map,
      e.circuito,
      this.direccionNodo,
      puntosRuta,
      e.puntosFondo,
      tarjetas,
      this.capasMunicipio,
      this.posicionesPorDefecto
    )

    // Ruta y tramo elegido siempre por encima de los polígonos: si un polígono
    // se monta después, se pintaría sobre la línea y la cortaría.
    this.ruta?.bringToFront()
    this.segmento?.bringToFront()
  }
}
