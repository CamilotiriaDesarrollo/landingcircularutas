import { ChangeDetectionStrategy, Component, computed, signal } from '@angular/core'
import { HojaInferior } from '@/components/hoja-inferior/hoja-inferior'
import { BancoConocimiento } from '@/components/banco-conocimiento/banco-conocimiento'
import {
  MODALIDADES,
  REGION_COLORS,
  TIPOS_EVENTO,
  COLOR_REGION_DESCONOCIDA,
  eventosInternacionales,
  type EventoInternacional,
} from '@/data/eventosInternacionales'
import {
  agruparPorRegion,
  cargarDatasetPublicado,
  claseModalidad,
  colorEvento,
  enlaceDe,
  enlacePrincipal,
  fechaEvento,
  filtrarEventos,
  resumenEvento,
  separarPorSolapa,
  ubicacionEvento,
} from '@/pages/internacionalizacion/internacionalizacion.modelo'

type Solapa = 'abiertas' | 'cerradas'

/**
 * Ventana Internacional en el teléfono: la misma lista de convocatorias que en
 * escritorio, agrupada por región, sin el mapa mundial (no se carga Leaflet).
 * Los filtros se pliegan bajo un botón, cada tarjeta abre su ficha completa en
 * una hoja inferior y el Banco de Conocimiento sigue debajo.
 *
 * El botón del equipo para lanzar el scraper no se muestra aquí: es una
 * herramienta interna que se usa desde escritorio.
 */
@Component({
  selector: 'app-ventana-movil',
  imports: [HojaInferior, BancoConocimiento],
  templateUrl: './ventana-movil.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VentanaMovil {
  /** Arranca con el array embebido y se reemplaza con el JSON publicado. */
  private readonly eventos = signal<readonly EventoInternacional[]>(eventosInternacionales)

  protected readonly solapa = signal<Solapa>('abiertas')
  protected readonly filtroTipo = signal('')
  protected readonly filtroEstado = signal('')
  protected readonly filtroModalidad = signal('')
  protected readonly filtroPais = signal('')
  protected readonly filtrosAbiertos = signal(false)
  /** `undefined`: todavía nadie tocó el acordeón; se abre la primera región. */
  private readonly regionElegida = signal<string | null | undefined>(undefined)
  protected readonly seleccion = signal<EventoInternacional | null>(null)

  protected readonly tiposEvento = TIPOS_EVENTO
  protected readonly modalidades = MODALIDADES

  protected readonly paises = computed(() =>
    Array.from(new Set(this.eventos().map(e => e.pais))).sort()
  )
  private readonly porSolapa = computed(() => separarPorSolapa(this.eventos()))
  protected readonly numAbiertas = computed(() => this.porSolapa().abiertas.length)
  protected readonly numCerradas = computed(() => this.porSolapa().cerradas.length)
  protected readonly estadosDisponibles = computed(() =>
    Array.from(
      new Set(
        this.porSolapa()
          [this.solapa()].map(e => e.estado)
          .filter(Boolean)
      )
    ).sort()
  )

  protected readonly eventosFiltrados = computed(() =>
    filtrarEventos(this.porSolapa()[this.solapa()], {
      tipo: this.filtroTipo(),
      estado: this.filtroEstado(),
      modalidad: this.filtroModalidad(),
      pais: this.filtroPais(),
    })
  )
  protected readonly gruposRegion = computed(() => agruparPorRegion(this.eventosFiltrados()))
  protected readonly regionAbierta = computed(() => {
    const elegida = this.regionElegida()
    const grupos = this.gruposRegion()
    if (elegida === undefined) return grupos[0]?.region ?? null
    return grupos.some(g => g.region === elegida) ? elegida : null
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
  protected readonly numFiltros = computed(
    () =>
      [this.filtroTipo(), this.filtroEstado(), this.filtroModalidad(), this.filtroPais()].filter(
        Boolean
      ).length
  )

  protected readonly colorEvento = colorEvento
  protected readonly claseModalidad = claseModalidad
  protected readonly ubicacionEvento = ubicacionEvento
  protected readonly fechaEvento = fechaEvento
  protected readonly resumenEvento = resumenEvento
  protected readonly enlacePrincipal = enlacePrincipal

  constructor() {
    void cargarDatasetPublicado().then(datos => {
      if (datos) this.eventos.set(datos)
    })
  }

  // ── Acciones ─────────────────────────────────────────────────
  protected elegirSolapa(cual: Solapa): void {
    if (this.solapa() === cual) return
    this.solapa.set(cual)
    // El estado elegido es de la otra solapa y ahí no existe.
    this.filtroEstado.set('')
    this.regionElegida.set(undefined)
  }

  protected cambiarFiltro(cual: 'tipo' | 'estado' | 'modalidad' | 'pais', evento: Event): void {
    const valor = (evento.target as HTMLSelectElement).value
    const filtros = {
      tipo: this.filtroTipo,
      estado: this.filtroEstado,
      modalidad: this.filtroModalidad,
      pais: this.filtroPais,
    }
    filtros[cual].set(valor)
    this.regionElegida.set(undefined)
  }

  protected limpiarFiltros(): void {
    this.filtroTipo.set('')
    this.filtroEstado.set('')
    this.filtroModalidad.set('')
    this.filtroPais.set('')
    this.regionElegida.set(undefined)
  }

  protected alternarRegion(region: string): void {
    this.regionElegida.set(this.regionAbierta() === region ? null : region)
  }

  protected abrirFicha(ev: EventoInternacional): void {
    this.seleccion.set(ev)
  }

  protected cerrarFicha(): void {
    this.seleccion.set(null)
  }

  // ── Ficha ────────────────────────────────────────────────────
  protected colorRegion(region: string): string {
    return REGION_COLORS[region] ?? COLOR_REGION_DESCONOCIDA
  }

  protected rangoEvento(ev: EventoInternacional): string {
    if (!ev.fechaInicio) return ''
    return ev.fechaFin && ev.fechaFin !== ev.fechaInicio
      ? `${ev.fechaInicio} → ${ev.fechaFin}`
      : ev.fechaInicio
  }

  /** El enlace de inscripción, solo si es distinto del principal. */
  protected enlaceInscripcion(ev: EventoInternacional): string {
    const url = enlaceDe(ev.inscripcion)
    return url && url !== enlacePrincipal(ev) ? url : ''
  }
}
