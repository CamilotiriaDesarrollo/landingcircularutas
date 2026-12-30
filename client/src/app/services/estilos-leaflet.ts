import { Injectable, signal } from '@angular/core'

/**
 * La hoja de Leaflet ya no viaja dentro de `styles.css`: en angular.json va
 * como paquete aparte (`leaflet.css`, `inject: false`) y solo se pide en
 * escritorio, que es donde hay mapas. En el teléfono no se descarga.
 *
 * Se inserta ANTES de la hoja principal para conservar la cascada de siempre:
 * los ajustes propios (`.mcirc__leaflet .leaflet-*`, `.int-leaflet .leaflet-*`,
 * la tipografía de `.leaflet-container` en base.css) siguen ganando por orden
 * además de por especificidad, igual que cuando iba primera en `styles`.
 */
@Injectable({ providedIn: 'root' })
export class EstilosLeaflet {
  /** La hoja ya cargó (o falló: el mapa no debe quedarse esperando). */
  readonly listos = signal(false)
  private pedida = false

  asegurar(): void {
    if (this.pedida || typeof document === 'undefined') return
    this.pedida = true
    const enlace = document.createElement('link')
    enlace.rel = 'stylesheet'
    enlace.href = 'leaflet.css'
    enlace.onload = enlace.onerror = () => this.listos.set(true)
    const principal = document.head.querySelector('link[rel="stylesheet"]')
    document.head.insertBefore(enlace, principal)
  }
}
