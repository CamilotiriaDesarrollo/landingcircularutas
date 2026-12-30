import { Injectable, signal } from '@angular/core'

export type VistaApp = 'landing' | 'internacional'
/** Las tres ventanas del módulo de circulación (mismos nombres que en escritorio). */
export type VistaCirculacion = 'mapa' | 'grafico' | 'agenda'

export type DestinoMenu =
  | 'inicio'
  | 'mapa'
  | 'constelacion'
  | 'agenda'
  | 'ecosistema'
  | 'marco'
  | 'snc'
  | 'internacional'
  | 'banco'

export interface EntradaMenu {
  id: DestinoMenu
  etiqueta: string
  /** Texto corto que acompaña la entrada en el menú del teléfono. */
  detalle: string
}

/** Menú del teléfono: las secciones de la landing y las de la Ventana. */
export const MENU_MOVIL: { grupo: string; entradas: EntradaMenu[] }[] = [
  {
    grupo: 'Circulaturas',
    entradas: [
      { id: 'inicio', etiqueta: 'Inicio', detalle: 'Presentación de la plataforma' },
      { id: 'mapa', etiqueta: 'Mapa de circulación', detalle: 'Circuitos por región' },
      { id: 'constelacion', etiqueta: 'Constelación', detalle: 'Municipios que unen circuitos' },
      { id: 'agenda', etiqueta: 'Agenda de festivales', detalle: 'Festivales de Colombia 2026' },
      { id: 'ecosistema', etiqueta: 'Ecosistema de circulación', detalle: 'Fuentes y plataformas' },
      { id: 'marco', etiqueta: 'Marco normativo', detalle: 'Leyes, decretos y planes' },
      { id: 'snc', etiqueta: 'Conoce el SNC', detalle: 'Propósito y líneas de desarrollo' },
    ],
  },
  {
    grupo: 'Ventana Internacional',
    entradas: [
      {
        id: 'internacional',
        etiqueta: 'Convocatorias internacionales',
        detalle: 'Festivales, ferias y becas',
      },
      { id: 'banco', etiqueta: 'Banco de conocimiento', detalle: 'Sitios de referencia' },
    ],
  },
]

const ANCLAS: Record<DestinoMenu, string> = {
  inicio: 'inicio',
  mapa: 'mapa',
  constelacion: 'mapa',
  agenda: 'mapa',
  ecosistema: 'ecosistema',
  marco: 'marco',
  snc: 'snc',
  internacional: 'top',
  banco: 'banco-movil',
}

const VISTAS_CIRCULACION: Partial<Record<DestinoMenu, VistaCirculacion>> = {
  mapa: 'mapa',
  constelacion: 'grafico',
  agenda: 'agenda',
}

/**
 * Navegación de la plataforma. Sigue sin router, igual que antes: la vista
 * landing/ventana es estado local y la URL no cambia, así el botón «atrás»
 * del navegador se comporta como siempre. El menú del teléfono escribe aquí.
 */
@Injectable({ providedIn: 'root' })
export class Navegacion {
  readonly vista = signal<VistaApp>('landing')
  /** Ventana abierta del módulo de circulación en el teléfono. */
  readonly vistaCirculacion = signal<VistaCirculacion>('mapa')

  abrirInternacional(): void {
    this.vista.set('internacional')
    window.scrollTo({ top: 0, behavior: 'auto' })
  }

  volverALanding(): void {
    this.vista.set('landing')
    window.scrollTo({ top: 0, behavior: 'auto' })
  }

  irA(destino: DestinoMenu): void {
    const vistaCirculacion = VISTAS_CIRCULACION[destino]
    if (vistaCirculacion) this.vistaCirculacion.set(vistaCirculacion)

    const enVentana = destino === 'internacional' || destino === 'banco'
    this.vista.set(enVentana ? 'internacional' : 'landing')

    const ancla = ANCLAS[destino]
    if (ancla === 'top') {
      window.scrollTo({ top: 0, behavior: 'instant' })
      return
    }
    this.desplazarA(ancla)
  }

  /**
   * Lleva la sección al inicio de la pantalla. Espera a que exista: algunas
   * vistas se cargan diferidas (la Ventana, el banco) y el elemento aparece
   * unos cuadros después del clic. El salto es instantáneo a propósito: un
   * desplazamiento suave atravesaría bloques diferidos que cambian de alto
   * mientras se mueve, y terminaría corrido.
   */
  desplazarA(id: string): void {
    let intentos = 0
    const paso = () => {
      const el = document.getElementById(id)
      if (el) {
        el.scrollIntoView({ block: 'start', behavior: 'instant' })
        return
      }
      if (intentos++ < 180) requestAnimationFrame(paso)
    }
    requestAnimationFrame(paso)
  }
}
