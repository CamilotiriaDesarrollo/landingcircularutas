import { Injectable, signal } from '@angular/core'
import type { CircuitoPropuesto } from '@/data/circuitosPropuestos'
import { CIRCUITO_CONFIG, type RutaLinea } from '@/pages/mapa-circulacion/circuitos.comun'

/** Lo que la vista de teléfono usa de cada ruta: sin la polilínea. */
export type RutaSinTrazado = Omit<RutaLinea, 'puntos'>

type Estado = 'sin-pedir' | 'cargando' | 'lista' | 'error'

/**
 * Distancias y tiempos de los tramos para la vista de teléfono.
 *
 * Lee el MISMO `rutas_lineas.geojson` que el mapa de escritorio (no hay una
 * copia aparte de los datos) y aplica la misma regla: solo cuentan las rutas
 * de una familia de `CIRCUITO_CONFIG`, y una ruta se enlaza con su circuito
 * por familia + texto del recorrido. Como el archivo pesa (trae el trazado de
 * cada carretera), no se pide al abrir la página sino la primera vez que
 * alguien entra a una región; se descarta la geometría y se guardan solo las
 * propiedades.
 */
@Injectable({ providedIn: 'root' })
export class RutasCircuitos {
  readonly estado = signal<Estado>('sin-pedir')
  private readonly rutas = signal<RutaSinTrazado[]>([])

  pedir(): void {
    if (this.estado() === 'cargando' || this.estado() === 'lista') return
    this.estado.set('cargando')
    fetch('/data/rutas_lineas.geojson')
      .then(r => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        return r.json() as Promise<{
          features: { geometry?: { type?: string }; properties: RutaSinTrazado }[]
        }>
      })
      .then(fc => {
        this.rutas.set(
          fc.features
            .filter(
              f =>
                f.geometry?.type === 'LineString' && CIRCUITO_CONFIG[f.properties?.circuito ?? '']
            )
            .map(f => f.properties)
        )
        this.estado.set('lista')
      })
      .catch(() => this.estado.set('error'))
  }

  /** La ruta del circuito, o `null` si no tiene (circuitos de un solo nodo). */
  rutaDe(c: CircuitoPropuesto): RutaSinTrazado | null {
    return (
      this.rutas().find(r => r.circuito === c.tipoCircuito && r.ruta === c.recorridoTexto) ?? null
    )
  }
}
