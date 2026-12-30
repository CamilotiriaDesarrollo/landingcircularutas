import { Injectable, signal } from '@angular/core'

/**
 * Corte de teléfono de la plataforma. Es el mismo límite que ya usaban las
 * hojas de estilo (`@media (max-width: 767px)` en tirillaF, mapaCirculacion e
 * internacionalizacion; las tabletas desde 768 px conservan la vista de
 * escritorio), así que CSS y plantillas deciden igual.
 */
export const CONSULTA_MOVIL = '(max-width: 767px)'

/**
 * Dice si la pantalla es de teléfono. Se lee una sola vez al arrancar, antes
 * del primer render, para que en el teléfono nunca se pida el código del mapa
 * (Leaflet), la red (cytoscape, d3-force) ni sus datos pesados. Si la ventana
 * cruza el corte —girar una tableta pequeña, redimensionar el navegador— la
 * señal cambia y las plantillas conmutan de vista.
 */
@Injectable({ providedIn: 'root' })
export class Pantalla {
  private readonly consulta =
    typeof window !== 'undefined' && 'matchMedia' in window
      ? window.matchMedia(CONSULTA_MOVIL)
      : null

  readonly esMovil = signal(this.consulta?.matches ?? false)

  constructor() {
    this.consulta?.addEventListener('change', e => this.esMovil.set(e.matches))
  }
}
