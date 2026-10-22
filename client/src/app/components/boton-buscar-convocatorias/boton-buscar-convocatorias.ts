import { ChangeDetectionStrategy, Component, computed, signal, type OnDestroy } from '@angular/core'

/**
 * Dispara a demanda el scraper de convocatorias y muestra el progreso.
 *
 * Solo se renderiza en desarrollo (ver el `@if (esDev)` de quien lo usa). El
 * motivo no es estético: la API escucha solo en loopback y todavía no tiene
 * autenticación, así que en producción —donde el front es estático— no hay a
 * quién llamar. Habilitarlo en producción exige antes LDAP/SSO y Ethical
 * Hacking (DI-GSI-010).
 *
 * El botón NO publica nada: el scraper deja un Excel de cola que una persona
 * tiene que aprobar, y publicar es otro comando que no está expuesto por HTTP.
 */

const INTERVALO_MS = 3000
const ESTADOS_FINALES = ['terminada', 'fallida']

interface Corrida {
  id: string
  estado: string
  mensaje?: string
  codigoSalida?: number | null
  salida?: string[]
}

@Component({
  selector: 'app-boton-buscar-convocatorias',
  templateUrl: './boton-buscar-convocatorias.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BotonBuscarConvocatorias implements OnDestroy {
  protected readonly corrida = signal<Corrida | null>(null)
  protected readonly error = signal('')

  private temporizador: ReturnType<typeof setTimeout> | null = null

  protected readonly corriendo = computed(() => {
    const c = this.corrida()
    return c !== null && !ESTADOS_FINALES.includes(c.estado)
  })

  /** Última línea de salida del proceso, que es lo que se muestra como progreso. */
  protected readonly ultimaLinea = computed(() => {
    const salida = this.corrida()?.salida ?? []
    return salida.length > 0 ? salida[salida.length - 1] : ''
  })

  protected readonly nota = computed(() => {
    const c = this.corrida()
    if (!c) return ''
    if (c.estado === 'terminada') return c.mensaje || 'Corrida terminada.'
    if (c.estado === 'fallida') return c.mensaje || 'La corrida falló.'
    return this.ultimaLinea() || 'Consultando fuentes…'
  })

  ngOnDestroy(): void {
    if (this.temporizador !== null) clearTimeout(this.temporizador)
  }

  protected async buscar(): Promise<void> {
    this.error.set('')
    try {
      const r = await fetch('/api/internacional/scrape', { method: 'POST' })
      if (r.status === 409) {
        this.error.set('Ya hay una corrida en curso.')
        return
      }
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      const datos = (await r.json()) as Corrida
      this.corrida.set(datos)
      this.temporizador = setTimeout(() => void this.consultar(datos.id), INTERVALO_MS)
    } catch {
      this.error.set('No se pudo iniciar la corrida. Levanta el backend (dotnet run en server/).')
    }
  }

  private async consultar(id: string): Promise<void> {
    try {
      const r = await fetch(`/api/internacional/corridas/${id}`)
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      const datos = (await r.json()) as Corrida
      this.corrida.set(datos)
      if (!ESTADOS_FINALES.includes(datos.estado)) {
        this.temporizador = setTimeout(() => void this.consultar(id), INTERVALO_MS)
      }
    } catch {
      this.error.set('Se perdió el contacto con la API. ¿Sigue corriendo el backend?')
      this.corrida.set(null)
    }
  }
}
