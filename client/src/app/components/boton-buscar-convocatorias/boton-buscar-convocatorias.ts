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

  /** Qué corrida es la que se va a descargar, p. ej. `2026-10-22_1015`. */
  private readonly carpetaDescarga = computed(
    () => this.corrida()?.carpeta ?? this.ultima()?.carpeta ?? ''
  )

  /**
   * La carpeta en corto, para la barra de filtros: `2026-10-22_1015` → `22 oct, 10:15`.
   * Si el formato no es el esperado se muestra tal cual, que es más útil que
   * una cadena vacía.
   */
  protected readonly fechaCorrida = computed(() => {
    const m = /^(\d{4})-(\d{2})-(\d{2})_(\d{2})(\d{2})$/.exec(this.carpetaDescarga())
    if (!m) return this.carpetaDescarga()
    const meses = [
      'ene',
      'feb',
      'mar',
      'abr',
      'may',
      'jun',
      'jul',
      'ago',
      'sep',
      'oct',
      'nov',
      'dic',
    ]
    return `${Number(m[3])} ${meses[Number(m[2]) - 1]}, ${m[4]}:${m[5]}`
  })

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

  /**
   * «779 descartadas» a secas se lee como que el scraper tira casi todo. La
   * mayor parte no es descarte por calidad: es que ya se conocían. El reporte
   * trae las dos cifras separadas desde la corrida del 2026-10-22; si vienen
   * de una anterior, esta línea no se muestra en vez de inventarlas.
   */
  protected readonly desgloseDescartes = computed(() => {
    const t = this.corrida()?.totales ?? this.ultima()?.totales
    const noServian = t?.['descartados_no_servian']
    const yaConocidas = t?.['descartados_sin_novedad']
    if (noServian === undefined || yaConocidas === undefined) return ''
    return (
      `De las descartadas, ${yaConocidas} ya se conocían de antes y ` +
      `${noServian} no eran convocatorias o estaban vencidas. El desglose ` +
      'completo está en la hoja «Por qué se descartó» del Excel.'
    )
  })

  /**
   * Todo lo que antes ocupaba un bloque bajo los filtros vive ahora aquí: el
   * resumen de la corrida y el paso de aprobación. Es información que se
   * consulta cuando hace falta, no que deba estar siempre a la vista.
   */
  protected readonly tituloDescarga = computed(() => {
    const r = this.resumen()
    const d = this.desgloseDescartes()
    return (
      (r ? `${r}\n` : '') +
      (d ? `${d}\n\n` : r ? '\n' : '') +
      'Descarga el Excel de la cola. Marca cada fila como aprobada o rechazada en ' +
      'estado_revision, completa revisor y fecha_decision, y publica con:\n' +
      'python -m conecta_scraper publicar --entrada <archivo>'
    )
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
