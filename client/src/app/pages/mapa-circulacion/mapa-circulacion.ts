import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  effect,
  isDevMode,
  signal,
  viewChild,
  type OnDestroy,
  type OnInit,
} from '@angular/core'
import * as L from 'leaflet'
import type { Feature, FeatureCollection, LineString, Point } from 'geojson'
import {
  CIRCUITOS_PROPUESTOS,
  DEPARTAMENTOS_REGION,
  LIMITES_REGION,
  verificarAnclas,
  type CircuitoPropuesto,
} from '@/data/circuitosPropuestos'
import {
  TIPO_CONFIG,
  entidades,
  type EntidadCultural,
  type TipoEntidad,
} from '@/data/nodosCulturales'
import { FichaDesplegable } from './ficha-desplegable/ficha-desplegable'
import { TipoTabsCarrusel } from './tipo-tabs-carrusel/tipo-tabs-carrusel'
import { CapaCircuitoPropuesto, svgEspacio } from './capa-circuito'
import {
  CapaCircuitosPuntos,
  CapaDepartamentos,
  CapaRegion,
  CapaRutasFondo,
  ControlPan,
  encuadrar,
} from './capas-mapa'
import {
  CIRCUITO_CONFIG,
  CIRCUITO_PROPUESTO_COLOR,
  COLOMBIA_BOUNDS,
  aTitulo,
  esBiblioteca,
  esPendiente,
  formatearNombreBiblioteca,
  indicePuntoMasCercano,
  normDept,
  resolverDept,
  subtituloEspacio,
  totalesDeRuta,
  type EspacioCircuito,
  type RutaLinea,
  type VistaActiva,
} from './mapa-circulacion.logica'

const URL_DEPARTAMENTOS =
  'https://gist.githubusercontent.com/john-guerra/43c7656821069d00dcbc/raw/' +
  'be6a6e239cd5b5b803c6e7c2ec405b793a9064dd/colombia.geo.json'

@Component({
  selector: 'app-mapa-circulacion',
  imports: [FichaDesplegable, TipoTabsCarrusel],
  templateUrl: './mapa-circulacion.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MapaCirculacion implements OnInit, OnDestroy {
  // ── Constantes que en React eran estado sin UI que lo cambiara ──
  // Los circuitos son el modo permanente: esto es lo que se está construyendo.
  // En React quedaban ramas `!mostrarCircuitos` (el mapa general de entidades)
  // que con `mostrarCircuitos = true` constante eran inalcanzables; no se
  // portaron. Las vistas gráfico y tabla, que sí se usan, están abajo.
  protected readonly capa = 'general' as const

  // ── Estado ───────────────────────────────────────────────────
  protected readonly vista = signal<VistaActiva>('mapa')
  protected readonly dept = signal('Todos')
  protected readonly sel = signal<EntidadCultural | null>(null)
  protected readonly panMode = signal(false)
  /** Categoría activa (Patrimonio/Libro/Sonoro/...): nivel más alto que el
   *  circuito propuesto específico. Filtra la lista y lo pintado en el mapa. */
  protected readonly tipoCircuitoActivo = signal<string | null>('Circuito Libro')
  protected readonly circuitoSeleccionado = signal<string | null>(
    CIRCUITOS_PROPUESTOS[0]?.id ?? null
  )
  /** Región elegida en "Circuitos propuestos" (una a la vez). Abre con la del
   *  circuito activo. */
  protected readonly regionSeleccionada = signal<string | null>(
    CIRCUITOS_PROPUESTOS[0]?.region ?? null
  )
  protected readonly tramoSeleccionado = signal<number | null>(null)
  /** Espacio elegido desde la lista de la ficha: solo lo marca en el mapa
   *  (muestra su tarjeta aunque el zoom esté lejos), sin mover la cámara. */
  protected readonly espacioMarcado = signal<string | null>(null)
  // Secciones plegables de la ficha: cerradas al elegir un circuito.
  protected readonly infoAbierta = signal(false)
  protected readonly puntosAbiertos = signal(false)
  protected readonly rutaAbierta = signal(false)

  protected readonly circuitos = signal<EspacioCircuito[]>([])
  protected readonly rutasLineas = signal<RutaLinea[]>([])
  protected readonly municipiosCircuitos = signal<FeatureCollection | null>(null)
  private readonly geoData = signal<FeatureCollection | null>(null)
  /** Algún archivo de datos del mapa no se pudo cargar. */
  protected readonly errorDatos = signal(false)

  private readonly deptsSinDatos = new Set(entidades.map(e => e.departamento))

  // ── Derivados ────────────────────────────────────────────────
  protected readonly circuitosPropuestosFiltrados = computed(() => {
    const tipo = this.tipoCircuitoActivo()
    return tipo ? CIRCUITOS_PROPUESTOS.filter(c => c.tipoCircuito === tipo) : CIRCUITOS_PROPUESTOS
  })

  /** Jerarquía región -> circuitos: se elige la región y se despliegan sus
   *  circuitos, en vez de una lista plana de todos a la vez. */
  protected readonly regionesPropuestas = computed(() => {
    const porRegion = new Map<string, CircuitoPropuesto[]>()
    for (const c of this.circuitosPropuestosFiltrados()) {
      const lista = porRegion.get(c.region) ?? []
      lista.push(c)
      porRegion.set(c.region, lista)
    }
    return [...porRegion.entries()]
  })

  /** La región elegida solo cuenta si tiene circuitos del tipo activo. */
  protected readonly regionActiva = computed(() => {
    const sel = this.regionSeleccionada()
    return this.regionesPropuestas().some(([region]) => region === sel) ? sel : null
  })

  protected readonly circuitosRegion = computed(
    () => this.regionesPropuestas().find(([r]) => r === this.regionActiva())?.[1] ?? null
  )

  /** Si la región o la categoría no coinciden con el circuito seleccionado, se
   *  trata como si no hubiera nada activo: evita mostrar la ficha de un
   *  circuito que el filtro de arriba acaba de excluir. */
  protected readonly circuitoActivo = computed(() => {
    const encontrado = CIRCUITOS_PROPUESTOS.find(c => c.id === this.circuitoSeleccionado()) ?? null
    if (!encontrado || encontrado.region !== this.regionActiva()) return null
    const tipo = this.tipoCircuitoActivo()
    if (tipo && encontrado.tipoCircuito !== tipo) return null
    return encontrado
  })

  /** Región elegida y ningún circuito abierto: el mapa muestra la región. */
  protected readonly vistaRegion = computed(
    () => this.regionActiva() !== null && this.circuitoActivo() === null
  )

  protected readonly circuitosFiltradosPorTipo = computed(() => {
    const tipo = this.tipoCircuitoActivo()
    return tipo ? this.circuitos().filter(c => c.circuito === tipo) : this.circuitos()
  })

  protected readonly puntosFondo = computed(() =>
    this.circuitosFiltradosPorTipo().map(c => [c.lat, c.lng] as [number, number])
  )

  /** Rutas de fondo: sin la del circuito activo, que se dibuja aparte, sólida
   *  y encima; su copia punteada solo sumaría una segunda línea al lado. */
  protected readonly rutasLineasFiltradas = computed(() => {
    const tipo = this.tipoCircuitoActivo()
    const delTipo = tipo ? this.rutasLineas().filter(r => r.circuito === tipo) : this.rutasLineas()
    const activo = this.circuitoActivo()
    return activo
      ? delTipo.filter(
          r => !(r.circuito === activo.tipoCircuito && r.ruta === activo.recorridoTexto)
        )
      : delTipo
  })

  /** Tema del panel: color del TIPO activo, no un azul fijo. Responde a la
   *  categoría elegida aunque todavía no haya un circuito específico. */
  protected readonly temaCircuitoActivo = computed(() => {
    const tipo = this.circuitoActivo()?.tipoCircuito ?? this.tipoCircuitoActivo()
    return tipo ? (CIRCUITO_CONFIG[tipo] ?? null) : null
  })

  protected readonly rutaCircuitoActivo = computed(() => {
    const activo = this.circuitoActivo()
    if (!activo) return null
    return (
      this.rutasLineas().find(
        r => r.circuito === activo.tipoCircuito && r.ruta === activo.recorridoTexto
      ) ?? null
    )
  })

  /** La suma de los tramos tal como se ven listados, para que las cuentas
   *  cuadren a simple vista (ver totalesDeRuta). */
  protected readonly totalesRutaActiva = computed(() => totalesDeRuta(this.rutaCircuitoActivo()))

  protected readonly rutasDeRegion = computed(() => {
    const porCircuito = new Map<string, RutaLinea>()
    for (const c of this.circuitosRegion() ?? []) {
      const ruta = this.rutasLineas().find(
        r => r.circuito === c.tipoCircuito && r.ruta === c.recorridoTexto
      )
      if (ruta) porCircuito.set(c.id, ruta)
    }
    return porCircuito
  })

  protected readonly limitesRegion = computed(() => {
    const region = this.regionActiva()
    const circuitos = this.circuitosRegion()
    if (!region || !circuitos) return null
    const fijos = LIMITES_REGION[region]
    if (fijos) return L.latLngBounds(fijos)
    return L.latLngBounds(
      circuitos.flatMap(c => c.municipios.map(m => [m.lat, m.lng] as [number, number]))
    ).pad(0.2)
  })

  protected readonly departamentosRegion = computed((): FeatureCollection | null => {
    const geo = this.geoData()
    const region = this.regionActiva()
    if (!geo || !region) return null
    const codigos = new Set(DEPARTAMENTOS_REGION[region] ?? [])
    return {
      ...geo,
      features: geo.features.filter(f =>
        codigos.has(String((f.properties as { DPTO?: string } | null)?.DPTO ?? ''))
      ),
    }
  })

  /** Recorta de la ruta real solo el tramo elegido: mismo trazado OSRM, solo
   *  que acotado. Las rutas regeneradas traen los índices exactos (i0..i1);
   *  las que no, caen al punto más cercano a cada parada. */
  protected readonly segmentoTramoSeleccionado = computed((): [number, number][] | null => {
    const indice = this.tramoSeleccionado()
    const ruta = this.rutaCircuitoActivo()
    const activo = this.circuitoActivo()
    if (indice === null || !ruta || !activo) return null
    const tramo = ruta.tramos?.[indice]
    if (!tramo) return null
    const puntos = ruta.puntos
    if (tramo.i0 !== undefined && tramo.i1 !== undefined) {
      return puntos.slice(tramo.i0, tramo.i1 + 1)
    }
    const origen = activo.municipios.find(m => m.nombre === tramo.origen)
    const destino = activo.municipios.find(m => m.nombre === tramo.destino)
    if (!origen || !destino) return null
    const iOrigen = indicePuntoMasCercano(puntos, origen.lat, origen.lng)
    const iDestino = indicePuntoMasCercano(puntos, destino.lat, destino.lng)
    const [desde, hasta] = iOrigen <= iDestino ? [iOrigen, iDestino] : [iDestino, iOrigen]
    return puntos.slice(desde, hasta + 1)
  })

  /** El espacio que ancla cada municipio (en el orden del recorrido): el mismo
   *  del que salen el marcador y la parada, por eso tarjeta y lista coinciden. */
  protected readonly espaciosCircuitoActivo = computed(() => {
    const activo = this.circuitoActivo()
    if (!activo) return []
    const porId = new Map(this.circuitos().map(e => [e.id, e]))
    return activo.municipios.flatMap(m => {
      const e = porId.get(m.espacioId)
      return e ? [e] : []
    })
  })

  protected readonly circuitoCounts = computed(() => {
    const acc: Record<string, number> = {}
    for (const c of this.circuitos()) acc[c.circuito] = (acc[c.circuito] || 0) + 1
    return acc
  })

  protected readonly leyenda = computed(() =>
    Object.entries(CIRCUITO_CONFIG).map(([key, cfg]) => ({
      key,
      label: cfg.label,
      color: cfg.color,
      n: this.circuitoCounts()[key] ?? 0,
    }))
  )

  // ── Vistas gráfico y tabla (no dependen del mapa) ────────────
  protected readonly rankingDepts = (() => {
    const counts: Record<string, number> = {}
    for (const e of entidades) counts[e.departamento] = (counts[e.departamento] || 0) + 1
    return Object.entries(counts)
      .map(([d, n]) => ({ dept: d, count: n }))
      .sort((a, b) => b.count - a.count)
  })()

  protected readonly maxCount = this.rankingDepts[0]?.count ?? 1
  protected readonly totalEntidades = entidades.length

  protected readonly tablaDatos = (() => {
    const rows: Record<string, Record<TipoEntidad, number>> = {}
    for (const e of entidades) {
      if (!rows[e.departamento]) {
        rows[e.departamento] = { nodo: 0, infraestructura: 0, evento: 0, espacio_comunitario: 0 }
      }
      rows[e.departamento][e.tipo]++
    }
    return Object.entries(rows)
      .map(([d, tipos]) => ({
        dept: d,
        ...tipos,
        total: Object.values(tipos).reduce((a, b) => a + b, 0),
      }))
      .sort((a, b) => b.total - a.total)
  })()

  // ── Mapa ─────────────────────────────────────────────────────
  // Sin `.required`: el div solo existe en la vista mapa. Al pasar a gráfico o
  // tabla desaparece y el mapa se destruye, igual que en React, donde
  // `{vista === 'mapa' && <MapContainer/>}` desmontaba el contenedor entero.
  private readonly contenedor = viewChild<ElementRef<HTMLDivElement>>('mapa')
  private map?: L.Map
  private capaDepts?: CapaDepartamentos
  private capaPuntos?: CapaCircuitosPuntos
  private capaRutas?: CapaRutasFondo
  private capaRegion?: CapaRegion
  private capaCircuito?: CapaCircuitoPropuesto
  private controlPan?: ControlPan
  private encuadreAnterior = ''

  constructor() {
    // Un solo efecto: crea o destruye el mapa según exista el contenedor, y
    // después sincroniza las capas. Van juntos para que el orden sea
    // determinista (si fueran dos efectos, el de sincronizar podría correr
    // antes del de crear). Sincroniza un sistema externo; no escribe señales.
    effect(() => {
      const el = this.contenedor()?.nativeElement
      if (el && !this.map) this.crearMapa(el)
      else if (!el && this.map) this.destruirMapa()

      const estado = {
        geoData: this.geoData(),
        dept: this.dept(),
        vistaRegion: this.vistaRegion(),
        circuitosRegion: this.circuitosRegion(),
        rutasDeRegion: this.rutasDeRegion(),
        departamentosRegion: this.departamentosRegion(),
        circuitoActivo: this.circuitoActivo(),
        municipios: this.municipiosCircuitos(),
        espacios: this.espaciosCircuitoActivo(),
        rutaReal: this.rutaCircuitoActivo(),
        segmento: this.segmentoTramoSeleccionado(),
        marcado: this.espacioMarcado(),
        fondo: this.puntosFondo(),
        puntos: this.circuitosFiltradosPorTipo(),
        rutas: this.rutasLineasFiltradas(),
        color: this.temaCircuitoActivo()?.color ?? CIRCUITO_PROPUESTO_COLOR,
        limites: this.limitesRegion(),
        pan: this.panMode(),
      }
      if (!this.map) return
      this.sincronizarMapa(estado)
    })
  }

  ngOnInit(): void {
    this.cargar<FeatureCollection>(URL_DEPARTAMENTOS, d => this.geoData.set(d), false)
    this.cargar<FeatureCollection>('/data/circuitos.geojson', fc => {
      const filas = fc.features
        .filter(f => f.geometry?.type === 'Point')
        .map(f => {
          const [lng, lat] = (f.geometry as Point).coordinates
          return { ...(f.properties as object), lat, lng } as EspacioCircuito
        })
      this.circuitos.set(filas)
      if (isDevMode()) {
        try {
          const problemas = verificarAnclas(filas)
          if (problemas.length) {
            console.warn('Circuitos propuestos: anclas desactualizadas', problemas)
          }
        } catch (error) {
          console.error('Circuitos propuestos: no se pudieron verificar las anclas', error)
        }
      }
    })
    this.cargar<FeatureCollection>('/data/rutas_lineas.geojson', fc => {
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
      this.rutasLineas.set(rutas)
    })
    this.cargar<FeatureCollection>('/data/municipios_circuitos.geojson', fc =>
      this.municipiosCircuitos.set(fc)
    )
  }

  private cargar<T>(url: string, alLlegar: (d: T) => void, marcarError = true): void {
    fetch(url)
      .then(r => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        return r.json() as Promise<T>
      })
      .then(alLlegar)
      .catch(() => {
        if (marcarError) this.errorDatos.set(true)
      })
  }

  private crearMapa(el: HTMLDivElement): void {
    const map = L.map(el, {
      scrollWheelZoom: false,
      dragging: false,
      doubleClickZoom: false,
      zoomControl: true,
      preferCanvas: true,
    })
    map.fitBounds(COLOMBIA_BOUNDS, { padding: [10, 10] })
    this.map = map

    // Esri Light Gray (base + etiquetas aparte): sin límites marítimos
    // confusos en el mar y sin necesidad de API key.
    L.tileLayer(
      'https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}',
      { attribution: 'Tiles &copy; Esri', maxNativeZoom: 16 }
    ).addTo(map)
    L.tileLayer(
      'https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}',
      { maxNativeZoom: 16 }
    ).addTo(map)

    this.capaDepts = new CapaDepartamentos(map)
    this.capaPuntos = new CapaCircuitosPuntos(map)
    this.capaRutas = new CapaRutasFondo(map)
    this.capaRegion = new CapaRegion(map, c => this.elegirCircuito(c))
    this.capaCircuito = new CapaCircuitoPropuesto(map)
    this.controlPan = new ControlPan(map, () => this.panMode.update(v => !v))
    // Al recrear el mapa (volver de gráfico/tabla) hay que volver a encuadrar.
    this.encuadreAnterior = ''
  }

  private destruirMapa(): void {
    this.capaCircuito?.destruir()
    this.capaRegion?.destruir()
    this.capaRutas?.destruir()
    this.capaPuntos?.destruir()
    this.capaDepts?.destruir()
    this.controlPan?.destruir()
    this.map?.remove()
    this.capaCircuito = undefined
    this.capaRegion = undefined
    this.capaRutas = undefined
    this.capaPuntos = undefined
    this.capaDepts = undefined
    this.controlPan = undefined
    this.map = undefined
  }

  private sincronizarMapa(e: {
    geoData: FeatureCollection | null
    dept: string
    vistaRegion: boolean
    circuitosRegion: CircuitoPropuesto[] | null
    rutasDeRegion: Map<string, RutaLinea>
    departamentosRegion: FeatureCollection | null
    circuitoActivo: CircuitoPropuesto | null
    municipios: FeatureCollection | null
    espacios: EspacioCircuito[]
    rutaReal: RutaLinea | null
    segmento: [number, number][] | null
    marcado: string | null
    fondo: [number, number][]
    puntos: EspacioCircuito[]
    rutas: RutaLinea[]
    color: string
    limites: L.LatLngBounds | null
    pan: boolean
  }): void {
    const map = this.map!

    if (e.pan) map.dragging.enable()
    else map.dragging.disable()
    this.controlPan?.sincronizar(e.pan)

    this.capaDepts?.actualizar(e.geoData, f => this.estiloDept(f))

    this.capaRegion?.actualizar(
      e.vistaRegion && e.circuitosRegion
        ? {
            circuitos: e.circuitosRegion,
            rutas: e.rutasDeRegion,
            departamentos: e.departamentosRegion,
            color: e.color,
          }
        : null
    )

    this.capaRutas?.actualizar(e.vistaRegion ? null : e.rutas)
    this.capaPuntos?.actualizar(e.vistaRegion ? null : e.puntos)

    this.capaCircuito?.actualizar(
      e.circuitoActivo
        ? {
            circuito: e.circuitoActivo,
            poligonos: e.municipios,
            espacios: e.espacios,
            rutaReal: e.rutaReal,
            mostrarRuta: true,
            segmentoResaltado: e.segmento,
            espacioMarcado: e.marcado,
            puntosFondo: e.fondo,
          }
        : null
    )

    // Encuadre solo cuando cambia el objetivo, no en cada redibujo.
    const clave = `${e.circuitoActivo?.id ?? ''}|${e.vistaRegion ? this.regionActiva() : ''}`
    if (clave !== this.encuadreAnterior) {
      this.encuadreAnterior = clave
      encuadrar(map, e.circuitoActivo, e.vistaRegion ? e.limites : null)
    }
  }

  private estiloDept(feature?: Feature): L.PathOptions {
    const props = feature?.properties as { NOMBRE_DPT?: string; name?: string } | null
    const rawName = props?.NOMBRE_DPT || props?.name || ''
    const match = resolverDept(rawName, this.deptsSinDatos)
    const dept = this.dept()
    const activo = dept !== 'Todos' && !!match && normDept(match) === normDept(dept)
    return {
      color: activo ? '#512DA8' : '#c8bee8',
      weight: activo ? 2.5 : 0.7,
      fillColor: activo ? '#512DA8' : 'transparent',
      fillOpacity: activo ? 0.07 : 0,
      opacity: activo ? 1 : 0.55,
    }
  }

  ngOnDestroy(): void {
    this.destruirMapa()
  }

  // ── Acciones ─────────────────────────────────────────────────
  /** Elegir una región la marca con sus rutas (y cierra el circuito abierto);
   *  volver a tocarla la quita y deja el mapa completo. */
  protected elegirRegion(region: string): void {
    this.regionSeleccionada.set(this.regionActiva() === region ? null : region)
    this.circuitoSeleccionado.set(null)
    this.limpiarDetalle()
  }

  /** Tocar el circuito ya abierto lo cierra y vuelve a la región. */
  protected elegirCircuito(c: CircuitoPropuesto): void {
    this.regionSeleccionada.set(c.region)
    this.circuitoSeleccionado.update(sel => (sel === c.id ? null : c.id))
    this.limpiarDetalle()
  }

  protected elegirTipo(key: string): void {
    this.tipoCircuitoActivo.update(t => (t === key ? null : key))
    this.limpiarDetalle()
  }

  /** En React esto se hacía durante el render al cambiar `circuitoActivo?.id`;
   *  aquí va en las tres acciones que pueden cambiarlo. */
  private limpiarDetalle(): void {
    this.espacioMarcado.set(null)
    this.tramoSeleccionado.set(null)
    this.infoAbierta.set(false)
    this.puntosAbiertos.set(false)
    this.rutaAbierta.set(false)
  }

  protected alternarEspacio(id: string): void {
    this.espacioMarcado.update(actual => (actual === id ? null : id))
  }

  protected alternarTramo(i: number): void {
    this.tramoSeleccionado.update(actual => (actual === i ? null : i))
  }

  protected alternarDept(d: string): void {
    this.dept.update(actual => (actual === d ? 'Todos' : d))
  }

  // ── Ayudas para la plantilla ─────────────────────────────────
  protected readonly TIPO_CONFIG = TIPO_CONFIG
  protected readonly CIRCUITO_CONFIG = CIRCUITO_CONFIG
  protected readonly formatearNombreBiblioteca = formatearNombreBiblioteca
  protected readonly subtituloEspacio = subtituloEspacio
  protected readonly aTitulo = aTitulo
  protected readonly esPendiente = esPendiente
  protected readonly svgEspacio = svgEspacio
  protected readonly Math = Math

  protected nodoPrincipal(c: CircuitoPropuesto): string {
    return c.municipios.find(m => m.divipola === c.nodoPrincipalDivipola)?.nombre ?? ''
  }

  /** Bibliotecas primero: son el foco del circuito, el resto de tipo_lugar
   *  (centro histórico, etc.) va detrás. */
  protected espaciosDe(espacioId: string): EspacioCircuito[] {
    return this.espaciosCircuitoActivo()
      .filter(e => e.id === espacioId)
      .slice()
      .sort((a, b) => Number(esBiblioteca(b.tipo_lugar)) - Number(esBiblioteca(a.tipo_lugar)))
  }

  protected municipiosDeRegion(): number {
    const circuitos = this.circuitosRegion() ?? []
    return new Set(circuitos.flatMap(c => c.municipios.map(m => m.divipola))).size
  }

  protected etiquetaTipo(): string {
    const tipo = this.tipoCircuitoActivo()
    return tipo ? (CIRCUITO_CONFIG[tipo]?.label ?? '') : ''
  }
}
