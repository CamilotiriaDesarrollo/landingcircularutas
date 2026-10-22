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
  /** Carpeta que se puso el scraper, p. ej. `2026-10-22_0715`. */
  carpeta?: string | null
  totales?: Record<string, number> | null
  hayExcel?: boolean
}

/** Lo que devuelve `GET /api/internacional/ultima`. */
interface UltimaCorrida {
  carpeta: string
  fecha: string
  totales?: Record<string, number> | null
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

  /**
   * Última corrida que hay en disco al cargar la página. Puede ser de la tarea
   * semanal, no solo del botón: si solo se mirara la corrida de esta sesión,
   * la cola del cron —que es el disparador de producción— sería invisible.
   */
  protected readonly ultima = signal<UltimaCorrida | null>(null)

  /** Hay un Excel de cola que descargar: de esta corrida o de la última en disco. */
  protected readonly descargable = computed(
    () =>
      (this.corrida()?.estado === 'terminada' && this.corrida()?.hayExcel === true) ||
      this.ultima() !== null
  )

  protected readonly urlExcel = computed(() => {
    const c = this.corrida()
    return c?.estado === 'terminada' && c.hayExcel
      ? `/api/internacional/corridas/${c.id}/excel`
      : '/api/internacional/ultima/excel'
  })

  /** Qué corrida es la que se va a descargar. */
  protected readonly carpetaDescarga = computed(
    () => this.corrida()?.carpeta ?? this.ultima()?.carpeta ?? ''
  )

  /** Resumen de la corrida en una línea, para no abrir el Excel a ciegas. */
  protected readonly resumen = computed(() => {
    const t = this.corrida()?.totales ?? this.ultima()?.totales
    if (!t) return ''
    const partes: string[] = []
    // Se nombran explícitamente en vez de volcar el objeto: así el orden es
    // estable y una clave nueva del reporte no se cuela sin traducir.
    if (t['nuevos'] !== undefined) partes.push(`${t['nuevos']} nuevas`)
    if (t['descartados'] !== undefined) partes.push(`${t['descartados']} descartadas`)
    if (t['fuentes_consultadas'] !== undefined) {
      partes.push(`${t['fuentes_consultadas']} fuentes`)
    }
    if (t['con_error']) partes.push(`${t['con_error']} con error`)
    return partes.join(' · ')
  })

  constructor() {
    void this.cargarUltima()
  }

  ngOnDestroy(): void {
    if (this.temporizador !== null) clearTimeout(this.temporizador)
  }

  /** Sin backend esto simplemente no encuentra nada; no es un error que mostrar. */
  private async cargarUltima(): Promise<void> {
    try {
      const r = await fetch('/api/internacional/ultima')
      if (!r.ok) return
      this.ultima.set((await r.json()) as UltimaCorrida)
    } catch {
      /* el botón sigue sirviendo para lanzar una corrida nueva */
    }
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
      if (ESTADOS_FINALES.includes(datos.estado)) {
        // La corrida dejó una cola nueva: que el enlace apunte a esa.
        void this.cargarUltima()
      } else {
        this.temporizador = setTimeout(() => void this.consultar(id), INTERVALO_MS)
      }
    } catch {
      this.error.set('Se perdió el contacto con la API. ¿Sigue corriendo el backend?')
      this.corrida.set(null)
    }
  }
}
