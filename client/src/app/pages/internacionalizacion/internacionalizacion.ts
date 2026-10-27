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
import {
  BotonBuscarConvocatorias,
  modoEquipo,
} from '@/components/boton-buscar-convocatorias/boton-buscar-convocatorias'
// En un @defer de la plantilla: su catálogo son 210 fichas y el mapa tiene
// que pintar antes.
import { BancoConocimiento } from '@/components/banco-conocimiento/banco-conocimiento'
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
import { distributeEventPositions, type CountryOutlines } from './puntos-mapa'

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

// Algunos catálogos sitúan todas las convocatorias en el centro del país.
// Para territorios extensos se limita el acercamiento aunque haya un solo punto.
const COUNTRY_MAX_ZOOM: Record<string, number> = {
  'Estados Unidos': 4,
  Canadá: 4,
  China: 4,
  Australia: 4,
  Brasil: 4,
  Argentina: 5,
  Chile: 5,
  México: 5,
  India: 5,
  Japón: 5,
}

const RUTA_POLIGONOS = '/data/poligonos_paises_ventana.json'

const RESUMENES_SIN_AREA: Record<string, string> = {
  'ei-059': 'Cine realizado por mujeres',
  'ei-068': 'Teatro ecológico para jóvenes',
  'ei-069': 'Formación en artes escénicas',
  'ei-070': 'Ciudades y representaciones culturales',
}

function iconoEvento(color: string, seleccionado: boolean): L.DivIcon {
  return L.divIcon({
    className: `int-event-marker${seleccionado ? ' int-event-marker--selected' : ''}`,
    html: `<span class="int-event-marker__shape" style="color:${color}">
      <svg viewBox="0 0 24 30" width="20" height="25" aria-hidden="true">
        <path d="M12 1.5C6.2 1.5 2 5.8 2 11.5c0 7.2 10 16.5 10 16.5s10-9.3 10-16.5C22 5.8 17.8 1.5 12 1.5Z" fill="currentColor" stroke="white" stroke-width="1.6"/>
        <rect x="7.5" y="8.5" width="9" height="8" rx="1.2" fill="none" stroke="white" stroke-width="1.4"/>
        <path d="M7.5 11h9M10 7v3M14 7v3" fill="none" stroke="white" stroke-width="1.3" stroke-linecap="round"/>
      </svg>
    </span>`,
    iconSize: [20, 25],
    iconAnchor: [10, 24],
    popupAnchor: [0, -24],
  })
}

/** Agrupación de la lista filtrada por región, para el acordeón horizontal. */
interface GrupoRegion {
  region: string
  color: string
  evs: EventoInternacional[]
}

@Component({
  selector: 'app-internacionalizacion-page',
  imports: [BotonBuscarConvocatorias, BancoConocimiento],
  templateUrl: './internacionalizacion.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class InternacionalizacionPage implements AfterViewInit, OnDestroy {
  /**
   * El botón del scraper: siempre en local; en producción solo para el equipo
   * (`?equipo` en la dirección o la clave ya guardada), porque allí corre en
   * GitHub Actions y pide clave. Ver `boton-buscar-convocatorias`.
   */
  protected readonly verCorridas = isDevMode() || modoEquipo()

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
  private readonly marcadores = new Map<string, L.Marker>()
  private poligonos: CountryOutlines = {}
  private posiciones = distributeEventPositions(eventosInternacionales, this.poligonos)

  constructor() {
    void this.cargarDataset()
    void this.cargarPoligonos()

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
    this.selectedEvento.set(null)
    this.expandedRegion.set(null)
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
    const pais = (evento.target as HTMLSelectElement).value
    this.filtroPais.set(pais)
    // Una ficha anterior no debe mantener el mapa enfocado fuera del nuevo país.
    this.selectedEvento.set(null)
    this.expandedRegion.set(pais ? (this.gruposRegion()[0]?.region ?? null) : null)
  }

  protected onFiltroTipo(evento: Event): void {
    this.filtroTipo.set((evento.target as HTMLSelectElement).value)
    this.ajustarSeleccionAlFiltro()
  }

  protected onFiltroEstado(evento: Event): void {
    this.filtroEstado.set((evento.target as HTMLSelectElement).value)
    this.ajustarSeleccionAlFiltro()
  }

  protected onFiltroModalidad(evento: Event): void {
    this.filtroModalidad.set((evento.target as HTMLSelectElement).value)
    this.ajustarSeleccionAlFiltro()
  }

  private ajustarSeleccionAlFiltro(): void {
    const visibles = this.eventosFiltrados()
    const seleccionado = this.selectedEvento()
    if (seleccionado && !visibles.some(e => e.id === seleccionado.id)) {
      this.selectedEvento.set(null)
    }
    const region = this.expandedRegion()
    const grupos = this.gruposRegion()
    if (region && !grupos.some(g => g.region === region)) {
      this.expandedRegion.set(grupos[0]?.region ?? null)
    }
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

  protected ubicacionEvento(ev: EventoInternacional): string {
    const ciudad = ev.ciudad?.trim()
    const pais = ev.pais?.trim()
    return ciudad && ciudad !== pais ? `${ciudad}, ${pais}` : pais || 'Ubicación no publicada'
  }

  protected fechaEvento(ev: EventoInternacional): string {
    if (ev.fechaInicio) {
      return ev.fechaFin && ev.fechaFin !== ev.fechaInicio
        ? `Evento: ${ev.fechaInicio} → ${ev.fechaFin}`
        : `Evento: ${ev.fechaInicio}`
    }
    return ev.fechaLimite ? `Cierre: ${ev.fechaLimite}` : 'Fecha no publicada'
  }

  /** El catálogo no trae descripciones. La línea temática se construye solo
   * con campos publicados, sin atribuir al evento información inventada. */
  protected resumenEvento(ev: EventoInternacional): string {
    const area = RESUMENES_SIN_AREA[ev.id] || ev.sector?.trim() || ev.disciplina?.trim()
    const tema = area?.split(/\s*[/;,]\s*/)[0]?.trim()
    return tema ? `Enfoque: ${tema}` : 'Encuentro cultural internacional'
  }

  /** Algunas fuentes guardan «www.» sin protocolo o varios enlaces en un campo. */
  protected enlacePrincipal(ev: EventoInternacional): string {
    for (const fuente of [ev.web, ev.inscripcion]) {
      const encontrado = fuente?.match(/https?:\/\/[^\s]+|www\.[^\s]+/i)?.[0]
      if (!encontrado) continue
      const candidato = encontrado.replace(/[),.;]+$/, '')
      try {
        const url = new URL(/^www\./i.test(candidato) ? `https://${candidato}` : candidato)
        if (url.protocol === 'http:' || url.protocol === 'https:') return url.href
      } catch {
        // Una fuente sin URL válida no se convierte en un enlace roto.
      }
    }
    return ''
  }

  /* ── Mapa: marcadores ── */
  /** Trae el JSON publicado; si no está, se queda con el array embebido. */
  private async cargarDataset(): Promise<void> {
    try {
      const respuesta = await fetch(RUTA_DATASET)
      if (!respuesta.ok) throw new Error(`HTTP ${respuesta.status}`)
      const datos = (await respuesta.json()) as EventoInternacional[]
      if (Array.isArray(datos) && datos.length > 0) {
        this.posiciones = distributeEventPositions(datos, this.poligonos)
        this.eventos.set(datos)
      }
    } catch {
      // Sin JSON publicado la página sigue funcionando con los datos embebidos.
    }
  }

  private async cargarPoligonos(): Promise<void> {
    try {
      const respuesta = await fetch(RUTA_POLIGONOS)
      if (!respuesta.ok) throw new Error(`HTTP ${respuesta.status}`)
      const datos = (await respuesta.json()) as { countries?: CountryOutlines }
      if (!datos.countries) return
      this.poligonos = datos.countries
      this.posiciones = distributeEventPositions(this.eventos(), this.poligonos)
      this.sincronizarMarcadores(this.eventosFiltrados(), this.selectedEvento())
      this.aplicarVista(this.selectedEvento(), this.expandedRegion(), this.filtroPais())
    } catch {
      // Las coordenadas originales siguen disponibles si falla este recurso.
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
    conPunto.forEach(ev => {
      vigentes.add(ev.id)
      const color = REGION_COLORS[ev.region] ?? COLOR_REGION_DESCONOCIDA
      const isSelected = seleccionado?.id === ev.id
      const centro: L.LatLngTuple = this.posiciones.get(ev.id) ?? [ev.lat, ev.lng]
      const icono = iconoEvento(color, isSelected)

      const existente = this.marcadores.get(ev.id)
      if (existente) {
        existente.setLatLng(centro)
        existente.setIcon(icono)
        existente.setTooltipContent(this.contenidoTooltip(ev))
        return
      }

      const marcador = L.marker(centro, { icon: icono })
      marcador.on('click', () => this.onMarkerClick(ev))
      // <Tooltip direction="top" offset={[0,-5]} opacity={0.96}>: se construye
      // como nodo DOM para que el texto se escape igual que en JSX.
      marcador.bindTooltip(this.contenidoTooltip(ev), {
        className: 'int-tooltip-wrap',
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
    cont.style.setProperty('--int-region-color', REGION_COLORS[ev.region] ?? COLOR_REGION_DESCONOCIDA)

    const nombre = document.createElement('strong')
    nombre.textContent = ev.nombre

    const lugar = document.createElement('span')
    lugar.textContent = `${ev.ciudad}, ${ev.pais}`

    cont.append(nombre, lugar)
    return cont
  }

  private contenidoPopup(ev: EventoInternacional): HTMLElement {
    const cont = document.createElement('div')
    cont.className = 'int-map-popup'
    cont.style.setProperty('--int-region-color', REGION_COLORS[ev.region] ?? COLOR_REGION_DESCONOCIDA)

    const nombre = document.createElement('strong')
    nombre.className = 'imp-nombre'
    nombre.textContent = ev.nombre

    const lugar = document.createElement('span')
    lugar.className = 'imp-loc'
    lugar.textContent = `${ev.ciudad}, ${ev.pais}`
    cont.append(nombre, lugar)

    if (this.posicionAproximada(ev)) {
      const aproximado = document.createElement('small')
      aproximado.className = 'imp-note'
      aproximado.textContent = 'Punto aproximado'
      cont.append(aproximado)
    }
    return cont
  }

  private posicionAproximada(ev: EventoInternacional): boolean {
    const posicion = this.posiciones.get(ev.id)
    return !!posicion && ev.lat !== null && ev.lng !== null
      && (Math.abs(posicion[0] - ev.lat) > 0.001 || Math.abs(posicion[1] - ev.lng) > 0.001)
  }

  private puntosDelPais(pais: string): L.LatLng[] {
    return this.eventos()
      .filter(ev => ev.pais === pais)
      .map(ev => this.posiciones.get(ev.id))
      .filter((point): point is [number, number] => !!point)
      .map(point => L.latLng(point))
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
      const punto = this.posiciones.get(evento.id) ?? [evento.lat, evento.lng]
      map.stop()
      map.setView(punto, 8, { animate: true, duration: 0.7 })
      map.closePopup()
      L.popup({ className: 'int-popup-wrap', offset: [0, -6], autoPan: false })
        .setLatLng(punto)
        .setContent(this.contenidoPopup(evento))
        .openOn(map)
      return
    }

    map.closePopup()
    if (pais) {
      // El catálogo publicado puede traer países nuevos. Sus coordenadas
      // determinan el encuadre sin depender de una lista manual de centros.
      const puntos = this.puntosDelPais(pais)
      if (puntos.length) {
        map.fitBounds(L.latLngBounds(puntos), {
          padding: [42, 42],
          maxZoom: COUNTRY_MAX_ZOOM[pais] ?? 6,
          animate: true,
          duration: 0.8,
        })
        return
      }
      const centro = COUNTRY_CENTERS[pais]
      if (centro) {
        map.setView(centro, 5, { animate: true, duration: 0.8 })
        return
      }
    }

    const limites = region ? REGION_BOUNDS[region] : undefined
    if (limites) {
      map.fitBounds(limites, { padding: [24, 24], animate: true, duration: 0.9 })
    } else {
      map.fitBounds(WORLD_BOUNDS, { padding: [10, 10], animate: true, duration: 0.8 })
    }
  }
}
