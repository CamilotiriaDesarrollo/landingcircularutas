import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  effect,
  isDevMode,
  signal,
  viewChild,
  type AfterViewInit,
  type OnDestroy,
} from '@angular/core'
import { BotonBuscarConvocatorias } from '@/components/boton-buscar-convocatorias/boton-buscar-convocatorias'
// En un @defer de la plantilla: su catálogo son 210 fichas y el mapa tiene
// que pintar antes.
import { Fuentes } from '@/components/fuentes/fuentes'
import * as L from 'leaflet'
import {
  COLOR_REGION_DESCONOCIDA,
  COUNTRY_CENTERS,
  REGION_COLORS,
  REGIONES,
  TIPOS_EVENTO,
  eventosInternacionales,
  type EventoInternacional,
} from '@/data/eventosInternacionales'

/** Dataset publicado por el scraper tras la aprobación humana.
 *
 *  Es el MISMO archivo que consume el front de React: publicar en uno y no en
 *  el otro es como se desincronizan los datasets. El array embebido en
 *  `@/data` queda como respaldo si el JSON todavía no está publicado. */
const RUTA_DATASET = '/data/eventosInternacionales.json'

const WORLD_BOUNDS: L.LatLngBoundsLiteral = [
  [-60, -170],
  [75, 180],
]

const REGION_BOUNDS: Record<string, L.LatLngBoundsLiteral> = {
  Europa: [
    [34, -25],
    [72, 42],
  ],
  'América del Sur': [
    [-56, -82],
    [13, -34],
  ],
  'América del Norte': [
    [15, -170],
    [72, -52],
  ],
  'América Central': [
    [7, -92],
    [23, -60],
  ],
  Asia: [
    [1, 26],
    [55, 148],
  ],
  África: [
    [-35, -18],
    [38, 52],
  ],
  Oceanía: [
    [-47, 110],
    [-8, 180],
  ],
}

function jitter(val: number, idx: number, scale = 0.08): number {
  return val + (((idx * 17 + 7) % 10) - 4.5) * scale
}

/** Agrupación de la lista filtrada por región, para el acordeón horizontal. */
interface GrupoRegion {
  region: string
  color: string
  evs: EventoInternacional[]
}

@Component({
  selector: 'app-internacionalizacion-page',
  imports: [BotonBuscarConvocatorias, Fuentes],
  templateUrl: './internacionalizacion.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class InternacionalizacionPage implements AfterViewInit, OnDestroy {
  /** Equivale al `import.meta.env.DEV` que usa React para el mismo botón. */
  protected readonly esDev = isDevMode()

  private readonly contenedorMapa = viewChild.required<ElementRef<HTMLDivElement>>('mapa')

  /* ── Estado (useState en React) ── */
  protected readonly selectedEvento = signal<EventoInternacional | null>(null)
  protected readonly expandedRegion = signal<string | null>('Europa')
  protected readonly filtroTipo = signal('')
  protected readonly filtroEstado = signal('')
  protected readonly filtroModalidad = signal('')
  protected readonly filtroPais = signal('')

  protected readonly tiposEvento = TIPOS_EVENTO

  /** Arranca con el array embebido y se reemplaza con el JSON publicado. */
  private readonly eventos = signal<readonly EventoInternacional[]>(eventosInternacionales)

  protected readonly paises = computed(() =>
    Array.from(new Set(this.eventos().map(e => e.pais))).sort()
  )

  /**
   * Abiertas o cerradas. Es una pestaña y no un filtro más porque no son dos
   * vistas del mismo interés: de las 228 del maestro, 189 ya cerraron. Sin
   * separarlas, quien entra a buscar a qué postularse tiene que pescar 39
   * oportunidades vivas entre 189 vencidas.
   *
   * «Cerrada» es exactamente `estado === 'Finalizado'`. Lo demás —«Próximo»,
   * «En curso», «Convocatoria anual», «Abierta periódicamente» y las que no
   * declaran estado— cuenta como abierta: son convocatorias recurrentes o sin
   * plazo publicado, y darlas por cerradas sería afirmar algo que el maestro
   * no dice.
   */
  protected readonly solapa = signal<'abiertas' | 'cerradas'>('abiertas')

  private readonly porSolapa = computed(() => {
    const cerradas = this.eventos().filter(e => e.estado === 'Finalizado')
    const abiertas = this.eventos().filter(e => e.estado !== 'Finalizado')
    return { abiertas, cerradas }
  })

  protected readonly numAbiertas = computed(() => this.porSolapa().abiertas.length)
  protected readonly numCerradas = computed(() => this.porSolapa().cerradas.length)

  /**
   * Los estados que de verdad hay en la solapa activa. El desplegable los
   * traía fijos («Próximo», «Finalizado»), y con las dos solapas eso dejaba
   * opciones que no pueden dar nada: «Finalizado» dentro de Abiertas devuelve
   * cero por definición. Además el maestro trae estados que no estaban en la
   * lista fija —«Convocatoria anual», «Abierta periódicamente»— y no había
   * forma de filtrar por ellos.
   */
  protected readonly estadosDisponibles = computed(() =>
    Array.from(new Set(this.porSolapa()[this.solapa()].map(e => e.estado).filter(Boolean))).sort()
  )

  protected readonly eventosFiltrados = computed(() => {
    const filtroTipo = this.filtroTipo()
    const filtroEstado = this.filtroEstado()
    const filtroModalidad = this.filtroModalidad()
    const filtroPais = this.filtroPais()
    const base = this.porSolapa()[this.solapa()]
    return base.filter(e => {
      if (filtroTipo && e.tipo !== filtroTipo) return false
      if (filtroEstado && e.estado !== filtroEstado) return false
      if (filtroModalidad && e.modalidad !== filtroModalidad) return false
      if (filtroPais && e.pais !== filtroPais) return false
      return true
    })
  })

  protected readonly numPaises = computed(
    () => new Set(this.eventosFiltrados().map(e => e.pais)).size
  )
  protected readonly numRegiones = computed(
    () => new Set(this.eventosFiltrados().map(e => e.region)).size
  )
  protected readonly numProximos = computed(
    () => this.eventosFiltrados().filter(e => e.estado === 'Próximo').length
  )

  protected readonly hayFiltros = computed(
    () =>
      !!(this.filtroTipo() || this.filtroEstado() || this.filtroModalidad() || this.filtroPais())
  )

  /**
   * Los eventos agrupados por región, en el orden del catálogo.
   *
   * DIVERGENCIA INTENCIONAL respecto a React: allí el JSX hacía
   * `REGIONES.map(...)`, así que un evento con una región fuera del catálogo
   * —o vacía— no caía en ningún grupo y **desaparecía de la lista sin
   * rastro**, aunque su pin sí saliera en el mapa. Pasó de verdad: las 3
   * primeras convocatorias publicadas por el scraper llegaron con `region: ''`
   * y la cabecera contaba 70 mientras la lista mostraba 67.
   *
   * Aquí los sobrantes van a un grupo visible al final. La página no debe
   * esconder datos que recibió: si el dato viene mal, que se vea que viene mal.
   */
  protected readonly gruposRegion = computed<GrupoRegion[]>(() => {
    const eventos = this.eventosFiltrados()
    const grupos: GrupoRegion[] = []
    const agrupados = new Set<EventoInternacional>()

    for (const region of REGIONES) {
      const evs = eventos.filter(e => e.region === region)
      if (evs.length === 0) continue
      evs.forEach(e => agrupados.add(e))
      grupos.push({ region, color: REGION_COLORS[region] ?? COLOR_REGION_DESCONOCIDA, evs })
    }

    const sueltos = eventos.filter(e => !agrupados.has(e))
    if (sueltos.length > 0) {
      grupos.push({
        region: 'Sin región asignada',
        color: COLOR_REGION_DESCONOCIDA,
        evs: sueltos,
      })
    }
    return grupos
  })

  /* ── Mapa (react-leaflet → API imperativa de Leaflet) ── */
  private map: L.Map | null = null
  private readonly marcadores = new Map<string, L.CircleMarker>()

  constructor() {
    void this.cargarDataset()

    // <CircleMarker> declarativo de react-leaflet: se crean, actualizan y
    // eliminan a mano según cambian la lista filtrada y la selección.
    effect(() => {
      const eventos = this.eventosFiltrados()
      const seleccionado = this.selectedEvento()
      if (!this.map) return
      this.sincronizarMarcadores(eventos, seleccionado)
    })

    // <MapViewController>: encuadra el mapa al cambiar evento / región / país.
    effect(() => {
      const evento = this.selectedEvento()
      const region = this.expandedRegion()
      const pais = this.filtroPais()
      if (!this.map) return
      this.aplicarVista(evento, region, pais)
    })

    // Aquí NO va el scroll a la card seleccionada. En React ese efecto
    // (InternacionalizacionPage.tsx:134-138) exige `typeof ref === 'object'`,
    // pero el padre le pasa un callback ref inline (línea 487), así que la
    // condición es siempre falsa y el scroll nunca ocurre: es código muerto.
    // Replicarlo "funcionando" sería añadir comportamiento que el original
    // no tiene.
  }

  ngAfterViewInit(): void {
    // <MapContainer bounds={WORLD_BOUNDS} boundsOptions={{padding:[10,10]}}
    //   scrollWheelZoom={false} zoomControl minZoom={2}>
    const map = L.map(this.contenedorMapa().nativeElement, {
      scrollWheelZoom: false,
      zoomControl: true,
      minZoom: 2,
    })
    map.fitBounds(WORLD_BOUNDS, { padding: [10, 10] })

    // Esri Light Gray (base + etiquetas aparte): sin límites marítimos
    // confusos en el mar, igual que en el mapa de Circulación Cultural.
    L.tileLayer(
      'https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}',
      { attribution: 'Tiles &copy; Esri', maxNativeZoom: 16 }
    ).addTo(map)
    L.tileLayer(
      'https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}',
      { maxNativeZoom: 16 }
    ).addTo(map)

    // <DisableScrollZoom />
    map.scrollWheelZoom.disable()

    this.map = map
    this.sincronizarMarcadores(this.eventosFiltrados(), this.selectedEvento())
    this.aplicarVista(this.selectedEvento(), this.expandedRegion(), this.filtroPais())
  }

  ngOnDestroy(): void {
    this.marcadores.clear()
    this.map?.remove()
    this.map = null
  }

  /* ── Handlers ── */
  protected limpiarFiltros(): void {
    this.filtroTipo.set('')
    this.filtroEstado.set('')
    this.filtroModalidad.set('')
    this.filtroPais.set('')
  }

  protected elegirSolapa(cual: 'abiertas' | 'cerradas'): void {
    if (this.solapa() === cual) return
    this.solapa.set(cual)
    // El estado elegido es de la otra solapa y ahí no existe: dejarlo puesto
    // deja la lista vacía sin que se vea por qué.
    this.filtroEstado.set('')
    // La selección y la región abierta son de la otra lista: dejarlas deja el
    // mapa encuadrado sobre un evento que ya no está en pantalla.
    this.selectedEvento.set(null)
    this.expandedRegion.set(null)
  }

  protected onFiltroPais(evento: Event): void {
    this.filtroPais.set((evento.target as HTMLSelectElement).value)
  }

  protected onFiltroTipo(evento: Event): void {
    this.filtroTipo.set((evento.target as HTMLSelectElement).value)
  }

  protected onFiltroEstado(evento: Event): void {
    this.filtroEstado.set((evento.target as HTMLSelectElement).value)
  }

  protected onFiltroModalidad(evento: Event): void {
    this.filtroModalidad.set((evento.target as HTMLSelectElement).value)
  }

  private onMarkerClick(ev: EventoInternacional): void {
    this.selectedEvento.update(prev => (prev?.id === ev.id ? null : ev))
    if (this.expandedRegion() !== ev.region) this.expandedRegion.set(ev.region)
  }

  protected onCardClick(ev: EventoInternacional): void {
    this.selectedEvento.update(prev => (prev?.id === ev.id ? null : ev))
  }

  protected alternarRegion(region: string): void {
    this.expandedRegion.update(prev => (prev === region ? null : region))
  }

  /* ── Helpers de plantilla ── */
  protected estaAbierta(region: string): boolean {
    return this.expandedRegion() === region
  }

  protected estaSeleccionado(ev: EventoInternacional): boolean {
    return this.selectedEvento()?.id === ev.id
  }

  protected colorEvento(ev: EventoInternacional): string {
    return REGION_COLORS[ev.region] ?? COLOR_REGION_DESCONOCIDA
  }

  /** `int-mod-badge--${ev.modalidad.toLowerCase().replace('í','i')}` del JSX. */
  protected claseModalidad(ev: EventoInternacional): string {
    return `int-mod-badge int-mod-badge--${ev.modalidad.toLowerCase().replace('í', 'i')}`
  }

  protected sufijoFecha(ev: EventoInternacional): string {
    return ev.fechaFin && ev.fechaFin !== ev.fechaInicio ? ` → ${ev.fechaFin}` : ''
  }

  protected mostrarWeb(ev: EventoInternacional): boolean {
    return !!ev.web?.startsWith('http')
  }

  protected mostrarInscripcion(ev: EventoInternacional): boolean {
    return !!ev.inscripcion?.startsWith('http') && ev.inscripcion !== ev.web
  }

  /* ── Mapa: marcadores ── */
  /** Trae el JSON publicado; si no está, se queda con el array embebido. */
  private async cargarDataset(): Promise<void> {
    try {
      const respuesta = await fetch(RUTA_DATASET)
      if (!respuesta.ok) throw new Error(`HTTP ${respuesta.status}`)
      const datos = (await respuesta.json()) as EventoInternacional[]
      if (Array.isArray(datos) && datos.length > 0) this.eventos.set(datos)
    } catch {
      // Sin JSON publicado la página sigue funcionando con los datos embebidos.
    }
  }

  private sincronizarMarcadores(
    eventos: readonly EventoInternacional[],
    seleccionado: EventoInternacional | null
  ): void {
    const map = this.map
    if (!map) return

    const vigentes = new Set<string>()
    // Solo los que tienen un punto real: a una convocatoria «a distancia» o
    // «rotativa» no se le inventa un pin.
    const conPunto = eventos.filter(
      (e): e is EventoInternacional & { lat: number; lng: number } =>
        typeof e.lat === 'number' && typeof e.lng === 'number'
    )
    conPunto.forEach((ev, i) => {
      vigentes.add(ev.id)
      const color = REGION_COLORS[ev.region] ?? COLOR_REGION_DESCONOCIDA
      const isSelected = seleccionado?.id === ev.id
      const centro: L.LatLngTuple = [jitter(ev.lat, i), jitter(ev.lng, i + 1)]
      const estilo: L.PathOptions = {
        fillColor: color,
        fillOpacity: isSelected ? 1 : 0.72,
        color: isSelected ? '#fff' : color,
        weight: isSelected ? 2 : 0.4,
      }

      const existente = this.marcadores.get(ev.id)
      if (existente) {
        existente.setLatLng(centro)
        existente.setStyle(estilo)
        existente.setRadius(isSelected ? 7 : 4)
        return
      }

      const marcador = L.circleMarker(centro, { ...estilo, radius: isSelected ? 7 : 4 })
      marcador.on('click', () => this.onMarkerClick(ev))
      // <Tooltip direction="top" offset={[0,-5]} opacity={0.96}>: se construye
      // como nodo DOM para que el texto se escape igual que en JSX.
      marcador.bindTooltip(this.contenidoTooltip(ev), {
        direction: 'top',
        offset: [0, -5],
        opacity: 0.96,
      })
      marcador.addTo(map)
      this.marcadores.set(ev.id, marcador)
    })

    for (const [id, marcador] of this.marcadores) {
      if (vigentes.has(id)) continue
      marcador.remove()
      this.marcadores.delete(id)
    }
  }

  private contenidoTooltip(ev: EventoInternacional): HTMLElement {
    const cont = document.createElement('div')
    cont.className = 'int-tooltip'

    const nombre = document.createElement('strong')
    nombre.textContent = ev.nombre

    const lugar = document.createElement('span')
    lugar.textContent = `${ev.ciudad}, ${ev.pais}`

    const detalle = document.createElement('span')
    detalle.textContent = `${ev.tipo} · ${ev.fechaInicio}`

    cont.append(nombre, lugar, detalle)
    return cont
  }

  /* ── Mapa: encuadre (MapViewController) ── */
  private aplicarVista(
    evento: EventoInternacional | null,
    region: string | null,
    pais: string
  ): void {
    const map = this.map
    if (!map) return

    if (evento && evento.lat !== null && evento.lng !== null) {
      map.setView([evento.lat, evento.lng], 8, { animate: true, duration: 0.7 })
      map.closePopup()
      L.popup({ className: 'int-popup-wrap', offset: [0, -6] })
        .setLatLng([evento.lat, evento.lng])
        .setContent(
          `
          <div class="int-map-popup">
            <p class="imp-tipo">${evento.tipo}</p>
            <strong class="imp-nombre">${evento.nombre}</strong>
            <p class="imp-loc">${evento.ciudad}, ${evento.pais}</p>
            ${evento.estado ? `<span class="imp-badge imp-badge--${evento.estado === 'Próximo' ? 'proximo' : 'fin'}">${evento.estado}</span>` : ''}
          </div>
        `
        )
        .openOn(map)
      return
    }

    map.closePopup()
    const limites = region ? REGION_BOUNDS[region] : undefined
    const centro = pais ? COUNTRY_CENTERS[pais] : undefined
    if (region && limites) {
      map.fitBounds(limites, { padding: [24, 24], animate: true, duration: 0.9 })
    } else if (pais && centro) {
      map.setView(centro, 5, { animate: true, duration: 0.8 })
    } else {
      map.fitBounds(WORLD_BOUNDS, { padding: [10, 10], animate: true, duration: 0.8 })
    }
  }
}
