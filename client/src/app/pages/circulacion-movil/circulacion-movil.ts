import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core'
import { CIRCUITOS_PROPUESTOS, type CircuitoPropuesto } from '@/data/circuitosPropuestos'
import {
  CIRCUITO_CONFIG,
  totalesDeRuta,
  type Tramo,
} from '@/pages/mapa-circulacion/circuitos.comun'
import { GRAFO_CIRCUITOS } from '@/pages/mapa-circulacion/grafo-circuitos.modelo'
import { Navegacion, type VistaCirculacion } from '@/services/navegacion'
import { IconoTipo } from './icono-tipo'
import { RutasCircuitos } from './rutas-circuitos'
import { ConstelacionMovil } from './constelacion-movil/constelacion-movil'
import { AgendaMovil } from './agenda-movil/agenda-movil'

interface RegionResumen {
  nombre: string
  circuitos: CircuitoPropuesto[]
  municipios: number
  /** Composición por familia, en el orden de CIRCUITO_CONFIG. */
  tipos: { key: string; label: string; color: string; n: number }[]
}

interface Parada {
  nombre: string
  divipola: number
  principal: boolean
  /** Tramo hacia la parada siguiente, si la ruta lo trae y coincide. */
  tramo: Tramo | null
}

const sinTildes = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()

const TIPOS = Object.entries(CIRCUITO_CONFIG).map(([key, cfg]) => ({ key, ...cfg }))

/**
 * Módulo de circulación en el teléfono. Sustituye el mapa interactivo por una
 * navegación de toque en tres niveles —región → circuitos → ficha del
 * circuito— y conserva las otras dos ventanas (constelación y agenda) en
 * versión de lista. Usa los mismos datos que el escritorio
 * (`CIRCUITOS_PROPUESTOS`, `GRAFO_CIRCUITOS`, `rutas_lineas.geojson`) y no
 * carga Leaflet, cytoscape ni d3-force.
 */
@Component({
  selector: 'app-circulacion-movil',
  imports: [IconoTipo, ConstelacionMovil, AgendaMovil],
  templateUrl: './circulacion-movil.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CirculacionMovil {
  private readonly navegacion = inject(Navegacion)
  private readonly rutas = inject(RutasCircuitos)
  protected readonly vista = this.navegacion.vistaCirculacion
  protected readonly CIRCUITO_CONFIG = CIRCUITO_CONFIG
  protected readonly tipos = TIPOS
  protected readonly Math = Math

  private readonly inicioPanel = viewChild<ElementRef<HTMLElement>>('inicioPanel')
  private readonly tituloNivel = viewChild<ElementRef<HTMLElement>>('tituloNivel')

  // ── Estado del recorrido ─────────────────────────────────────
  protected readonly region = signal<string | null>(null)
  protected readonly tipo = signal<string | null>(null)
  protected readonly circuitoId = signal<string | null>(null)

  protected readonly circuito = computed(
    () => CIRCUITOS_PROPUESTOS.find(c => c.id === this.circuitoId()) ?? null
  )
  protected readonly nivel = computed(() =>
    this.circuito() ? 'detalle' : this.region() ? 'circuitos' : 'regiones'
  )

  // ── Nivel 1: regiones ────────────────────────────────────────
  /** Mismo orden que el panel de escritorio: el de aparición en los datos. */
  protected readonly regiones: RegionResumen[] = (() => {
    const porRegion = new Map<string, CircuitoPropuesto[]>()
    for (const c of CIRCUITOS_PROPUESTOS) {
      porRegion.set(c.region, [...(porRegion.get(c.region) ?? []), c])
    }
    return [...porRegion.entries()].map(([nombre, circuitos]) => ({
      nombre,
      circuitos,
      municipios: new Set(circuitos.flatMap(c => c.municipios.map(m => m.divipola))).size,
      tipos: TIPOS.map(t => ({
        key: t.key,
        label: t.label,
        color: t.color,
        n: circuitos.filter(c => c.tipoCircuito === t.key).length,
      })).filter(t => t.n > 0),
    }))
  })()

  protected readonly totales = {
    circuitos: CIRCUITOS_PROPUESTOS.length,
    regiones: this.regiones.length,
    municipios: new Set(CIRCUITOS_PROPUESTOS.flatMap(c => c.municipios.map(m => m.divipola))).size,
  }

  protected readonly leyenda = TIPOS.map(t => ({
    ...t,
    n: CIRCUITOS_PROPUESTOS.filter(c => c.tipoCircuito === t.key).length,
  }))

  // ── Nivel 2: circuitos de la región ──────────────────────────
  protected readonly circuitosRegion = computed(() =>
    CIRCUITOS_PROPUESTOS.filter(c => c.region === this.region())
  )
  protected readonly tiposRegion = computed(() =>
    TIPOS.map(t => ({
      ...t,
      n: this.circuitosRegion().filter(c => c.tipoCircuito === t.key).length,
    }))
  )
  protected readonly circuitosFiltrados = computed(() => {
    const tipo = this.tipo()
    const lista = this.circuitosRegion()
    return tipo ? lista.filter(c => c.tipoCircuito === tipo) : lista
  })

  // ── Nivel 3: ficha del circuito ──────────────────────────────
  protected readonly estadoRutas = this.rutas.estado
  protected readonly ruta = computed(() => {
    const c = this.circuito()
    return c ? this.rutas.rutaDe(c) : null
  })
  protected readonly totalesRuta = computed(() => totalesDeRuta(this.ruta()))
  /** La ruta existe pero no hay carretera entre sus paradas (acceso fluvial o aéreo). */
  protected readonly sinVia = computed(() => {
    const r = this.ruta()
    return !!r && (!r.tramos || r.tramos.length === 0)
  })

  protected readonly paradas = computed<Parada[]>(() => {
    const c = this.circuito()
    if (!c) return []
    const tramos = this.ruta()?.tramos ?? []
    return c.municipios.map((m, i) => {
      const siguiente = c.municipios[i + 1]
      const t = tramos[i]
      // El tramo i va de la parada i a la i+1 (así se generaron las rutas).
      // Se comprueba por nombre para no atribuir un tramo a otra parada.
      const coincide =
        !!t &&
        !!siguiente &&
        sinTildes(t.origen) === sinTildes(m.nombre) &&
        sinTildes(t.destino) === sinTildes(siguiente.nombre)
      return {
        nombre: m.nombre,
        divipola: m.divipola,
        principal: m.divipola === c.nodoPrincipalDivipola,
        tramo: coincide ? t : null,
      }
    })
  })

  /** Tramos que no se pudieron ubicar entre dos paradas: se listan aparte. */
  protected readonly tramosSueltos = computed(() => {
    const ubicados = new Set(
      this.paradas()
        .map(p => p.tramo)
        .filter(Boolean)
    )
    return (this.ruta()?.tramos ?? []).filter(t => !ubicados.has(t))
  })

  protected readonly conexiones = computed(() => {
    const c = this.circuito()
    return c ? (GRAFO_CIRCUITOS.conexionesPorCircuito.get(c.id) ?? []) : []
  })

  protected nodoPrincipal(c: CircuitoPropuesto): string {
    return c.municipios.find(m => m.divipola === c.nodoPrincipalDivipola)?.nombre ?? ''
  }

  protected esPendiente(valor: string): boolean {
    return valor.trim().toLowerCase() === 'verificar'
  }

  protected colorDe(tipo: string): string {
    return CIRCUITO_CONFIG[tipo]?.color ?? '#4b3c89'
  }

  protected etiquetaDe(tipo: string): string {
    return CIRCUITO_CONFIG[tipo]?.label ?? tipo
  }

  // ── Acciones ─────────────────────────────────────────────────
  protected elegirVista(v: VistaCirculacion): void {
    this.vista.set(v)
  }

  protected elegirRegion(nombre: string): void {
    this.region.set(nombre)
    this.tipo.set(null)
    this.circuitoId.set(null)
    // Se pide aquí y no al abrir la página: es un archivo grande y solo hace
    // falta para la ficha. Al elegir un circuito suele estar ya descargado.
    this.rutas.pedir()
    this.alCambiarNivel()
  }

  protected elegirTipo(key: string | null): void {
    this.tipo.set(key)
  }

  protected elegirCircuito(c: CircuitoPropuesto): void {
    this.region.set(c.region)
    this.circuitoId.set(c.id)
    this.rutas.pedir()
    this.alCambiarNivel()
  }

  /** Desde la constelación o desde «comparte municipios con»: abre la ficha. */
  protected abrirCircuito(c: CircuitoPropuesto): void {
    this.vista.set('mapa')
    this.tipo.set(null)
    this.elegirCircuito(c)
  }

  protected volverARegiones(): void {
    this.region.set(null)
    this.tipo.set(null)
    this.circuitoId.set(null)
    this.alCambiarNivel()
  }

  protected volverACircuitos(): void {
    this.circuitoId.set(null)
    this.alCambiarNivel()
  }

  /** Lleva el inicio del panel a la vista (si quedó arriba) y el foco al
   *  título del nivel nuevo, para quien navega con lector de pantalla. */
  private alCambiarNivel(): void {
    requestAnimationFrame(() => {
      const inicio = this.inicioPanel()?.nativeElement
      if (inicio && inicio.getBoundingClientRect().top < 64) {
        inicio.scrollIntoView({ block: 'start', behavior: 'instant' })
      }
      this.tituloNivel()?.nativeElement.focus({ preventScroll: true })
    })
  }
}
