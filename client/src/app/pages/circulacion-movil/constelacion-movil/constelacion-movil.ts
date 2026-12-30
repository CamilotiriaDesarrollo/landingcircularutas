import { ChangeDetectionStrategy, Component, computed, output, signal } from '@angular/core'
import type { CircuitoPropuesto } from '@/data/circuitosPropuestos'
import { CIRCUITO_CONFIG } from '@/pages/mapa-circulacion/circuitos.comun'
import { GRAFO_CIRCUITOS } from '@/pages/mapa-circulacion/grafo-circuitos.modelo'

const POR_TANDA = 12

/**
 * Constelación en el teléfono: en vez de la red de nodos (cytoscape + d3),
 * una lista legible de los municipios que comparten dos o más circuitos —los
 * nodos de unión de la red—, de los que más circuitos reúnen a los que menos.
 * Usa el mismo modelo que la red de escritorio (`GRAFO_CIRCUITOS`): una
 * conexión existe solo cuando dos circuitos comparten un DIVIPOLA real.
 */
@Component({
  selector: 'app-constelacion-movil',
  templateUrl: './constelacion-movil.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ConstelacionMovil {
  readonly abrirCircuito = output<CircuitoPropuesto>()

  protected readonly region = signal('')
  protected readonly limite = signal(POR_TANDA)

  private readonly compartidos = [...GRAFO_CIRCUITOS.municipiosCompartidos].sort(
    (a, b) => b.circuitos.length - a.circuitos.length || a.nombre.localeCompare(b.nombre, 'es')
  )

  protected readonly cifras = (() => {
    let conexiones = 0
    let conectados = 0
    for (const lista of GRAFO_CIRCUITOS.conexionesPorCircuito.values()) {
      conexiones += lista.length
      if (lista.length) conectados++
    }
    return {
      municipios: GRAFO_CIRCUITOS.municipiosCompartidos.length,
      // Cada conexión aparece en la lista de sus dos circuitos.
      conexiones: conexiones / 2,
      conectados,
      circuitos: GRAFO_CIRCUITOS.circuitos.length,
    }
  })()

  protected readonly regiones = [...new Set(GRAFO_CIRCUITOS.circuitos.map(c => c.region))]

  protected readonly filtrados = computed(() => {
    const r = this.region()
    return r ? this.compartidos.filter(m => m.regiones.includes(r)) : this.compartidos
  })
  protected readonly visibles = computed(() => this.filtrados().slice(0, this.limite()))
  protected readonly restantes = computed(() => this.filtrados().length - this.visibles().length)

  protected cambiarRegion(valor: string): void {
    this.region.set(valor)
    this.limite.set(POR_TANDA)
  }

  protected verMas(): void {
    this.limite.update(n => n + POR_TANDA)
  }

  protected colorDe(tipo: string): string {
    return CIRCUITO_CONFIG[tipo]?.color ?? '#4b3c89'
  }

  protected etiquetaDe(tipo: string): string {
    return CIRCUITO_CONFIG[tipo]?.label ?? tipo
  }
}
