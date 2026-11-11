import {
  ChangeDetectionStrategy,
  Component,
  computed,
  isDevMode,
  signal,
  type OnDestroy,
} from '@angular/core'
import { RevisionConvocatorias } from '../revision-convocatorias/revision-convocatorias'

/**
 * Dispara a demanda el scraper de convocatorias y muestra el progreso.
 *
 * Habla con /api/internacional/, que tiene dos dueños con el mismo contrato:
 * - En local, la API .NET (server/), que lanza el scraper en la misma máquina.
 * - En Vercel, las funciones de client/api/internacional/, que lo lanzan en
 *   GitHub Actions y exigen la clave del equipo (cabecera `X-Clave-Equipo`).
 *
 * En producción solo lo ve el equipo: quien abre la página con `?equipo` una
 * vez, o ya dejó la clave guardada en ese navegador (ver `modoEquipo`). Al
 * ciudadano artista no le sirve un botón que pide una clave.
 *
 * El botón NO publica nada: el scraper deja una cola que una persona tiene
 * que aprobar. En producción eso se hace al lado, en «Revisar»
 * (`revision-convocatorias`); en local, con el comando `publicar`.
 */

/** En la nube cada consulta son dos o tres llamadas a la API de GitHub: no hace falta ir tan seguido. */
const INTERVALO_MS = isDevMode() ? 3000 : 10000
/** Consultas fallidas seguidas antes de dar la corrida por perdida: un tropiezo de red no es eso. */
const FALLOS_TOLERADOS = 3
const ESTADOS_FINALES = ['terminada', 'fallida']
const CLAVE_GUARDADA = 'circulaturas.claveEquipo'

function leerClave(): string {
  try {
    return localStorage.getItem(CLAVE_GUARDADA) ?? ''
  } catch {
    return ''
  }
}

function guardarClave(clave: string): void {
  try {
    if (clave) localStorage.setItem(CLAVE_GUARDADA, clave)
    else localStorage.removeItem(CLAVE_GUARDADA)
  } catch {
    /* sin almacenamiento la clave dura lo que dure la pestaña */
  }
}

/**
 * ¿Se muestra la herramienta del equipo en producción? Con `?equipo` en la
 * dirección (la primera vez) o con la clave ya guardada en este navegador.
 */
export function modoEquipo(): boolean {
  if (typeof location === 'undefined') return false
  return new URLSearchParams(location.search).has('equipo') || leerClave() !== ''
}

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
  /** Solo en la nube: la corrida en GitHub Actions, para ver el detalle si falla. */
  enlace?: string
}

/** Lo que devuelve `GET /api/internacional/ultima`. */
interface UltimaCorrida {
  carpeta: string
  fecha: string
  totales?: Record<string, number> | null
}

@Component({
  selector: 'app-boton-buscar-convocatorias',
  imports: [RevisionConvocatorias],
  templateUrl: './boton-buscar-convocatorias.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BotonBuscarConvocatorias implements OnDestroy {
  protected readonly corrida = signal<Corrida | null>(null)
  protected readonly error = signal('')

  /** Clave del equipo. En local la API .NET no la pide y se queda vacía. */
  protected readonly clave = signal(leerClave())
  /**
   * Hay que pedir la clave: en producción sin clave guardada, o cuando la API
   * respondió 401 (la clave cambió).
   */
  protected readonly pideClave = signal(!isDevMode() && leerClave() === '')
  protected readonly enProduccion = !isDevMode()
  protected readonly hayClave = computed(() => this.clave() !== '')
  protected readonly descargando = signal(false)
  /** El POST está en vuelo: en la nube tarda unos segundos, y un doble clic pedía dos corridas. */
  protected readonly iniciando = signal(false)

  private temporizador: ReturnType<typeof setTimeout> | null = null
  private fallos = 0
  /**
   * Sube cada vez que se empieza o se abandona un seguimiento. Una consulta
   * que vuelve de la red con otra generación ya no manda: sin esto, una
   * respuesta en vuelo al salir de la página volvía a programar el temporizador
   * y seguía consultando a GitHub durante toda la corrida.
   */
  private generacion = 0
  private destruido = false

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
    const aprobar = this.enProduccion
      ? 'Descarga el Excel de la cola. Para aprobar o rechazar no hace falta: usa «Revisar».'
      : 'Descarga el Excel de la cola. Marca cada fila como aprobada o rechazada en ' +
        'estado_revision, completa revisor y fecha_decision, y publica con:\n' +
        'python -m conecta_scraper publicar --entrada <archivo>'
    return (r ? `${r}\n` : '') + (d ? `${d}\n\n` : r ? '\n' : '') + aprobar
  })

  constructor() {
    if (!this.pideClave()) void this.cargarUltima()
  }

  ngOnDestroy(): void {
    this.destruido = true
    this.dejarDeSeguir()
  }

  private dejarDeSeguir(): void {
    this.generacion++
    if (this.temporizador !== null) clearTimeout(this.temporizador)
    this.temporizador = null
  }

  private pedir(ruta: string, init: RequestInit = {}): Promise<Response> {
    const clave = this.clave()
    return fetch(ruta, { ...init, headers: clave ? { 'X-Clave-Equipo': clave } : {} })
  }

  /**
   * Lo que la API dice cuando no hace lo pedido. En la nube sus mensajes
   * explican la causa (falta configurar Vercel, el token venció…), así que se
   * muestran tal cual.
   */
  private async motivo(r: Response, porDefecto: string): Promise<string> {
    if (r.status === 401) {
      this.olvidarClave()
      return 'Escribe la clave del equipo.'
    }
    try {
      const datos = (await r.json()) as { mensaje?: string }
      return datos.mensaje || porDefecto
    } catch {
      return porDefecto
    }
  }

  /** Sin backend esto simplemente no encuentra nada; no es un error que mostrar. */
  private async cargarUltima(): Promise<void> {
    try {
      const r = await this.pedir('/api/internacional/ultima')
      if (r.status === 401) {
        this.olvidarClave()
        return
      }
      if (r.status === 503) {
        this.error.set(await this.motivo(r, ''))
        return
      }
      if (!r.ok) return
      this.ultima.set((await r.json()) as UltimaCorrida)
    } catch {
      /* el botón sigue sirviendo para lanzar una corrida nueva */
    }
  }

  protected async entrar(evento: Event, campo: HTMLInputElement): Promise<void> {
    evento.preventDefault()
    const clave = campo.value.trim()
    if (!clave) return
    this.error.set('')
    this.clave.set(clave)
    const r = await this.pedir('/api/internacional/ultima').catch(() => null)
    if (r === null) {
      this.clave.set('')
      this.error.set('No hay conexión con la página. Intenta de nuevo.')
      return
    }
    if (r.status === 401) {
      this.clave.set('')
      this.error.set('Clave incorrecta.')
      return
    }
    if (!r.ok && r.status !== 404) {
      // 503 (falta configurar Vercel) o un fallo de GitHub: la clave ni se
      // llegó a comprobar, así que no se guarda.
      this.clave.set('')
      this.error.set(await this.motivo(r, 'No se pudo comprobar la clave.'))
      return
    }
    guardarClave(clave)
    this.pideClave.set(false)
    campo.value = ''
    if (r.ok) this.ultima.set((await r.json().catch(() => null)) as UltimaCorrida | null)
  }

  protected olvidarClave(): void {
    this.clave.set('')
    guardarClave('')
    this.pideClave.set(true)
  }

  /** Quita la clave de este navegador. */
  protected salir(): void {
    this.dejarDeSeguir()
    this.olvidarClave()
    this.ultima.set(null)
    this.corrida.set(null)
    this.error.set('')
  }

  protected async buscar(): Promise<void> {
    if (this.iniciando() || this.corriendo()) return
    this.iniciando.set(true)
    this.error.set('')
    try {
      const r = await this.pedir('/api/internacional/scrape', { method: 'POST' })
      if (r.status === 409) {
        // Ya hay una corriendo (la pidió otra persona, o es la programada): en
        // vez de un error, se sigue esa.
        const actual = (await r.json().catch(() => ({}))) as { id?: string }
        if (!actual.id) {
          this.error.set('Ya hay una corrida en curso.')
          return
        }
        this.corrida.set({ id: actual.id, estado: 'pendiente' })
        this.seguir(actual.id)
        return
      }
      if (!r.ok) {
        this.error.set(await this.motivo(r, 'No se pudo iniciar la corrida.'))
        return
      }
      const datos = (await r.json()) as Corrida
      this.corrida.set(datos)
      this.seguir(datos.id)
    } catch {
      this.error.set(
        this.enProduccion
          ? 'No se pudo iniciar la corrida en la nube. Intenta de nuevo en un momento.'
          : 'No se pudo iniciar la corrida. Levanta el backend (dotnet run en server/).'
      )
    } finally {
      this.iniciando.set(false)
    }
  }

  private seguir(id: string): void {
    this.dejarDeSeguir()
    this.fallos = 0
    const gen = this.generacion
    this.temporizador = setTimeout(() => void this.consultar(id, gen), INTERVALO_MS)
  }

  private async consultar(id: string, gen: number): Promise<void> {
    const vigente = () => !this.destruido && gen === this.generacion
    try {
      const r = await this.pedir(`/api/internacional/corridas/${id}`)
      if (!vigente()) return
      if (r.status === 401) {
        this.error.set(await this.motivo(r, ''))
        this.corrida.set(null)
        return
      }
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      const datos = (await r.json()) as Corrida
      if (!vigente()) return
      this.fallos = 0
      this.corrida.set(datos)
      if (ESTADOS_FINALES.includes(datos.estado)) {
        // La corrida dejó una cola nueva: que el enlace apunte a esa.
        void this.cargarUltima()
      } else {
        this.temporizador = setTimeout(() => void this.consultar(id, gen), INTERVALO_MS)
      }
    } catch {
      if (!vigente()) return
      if (++this.fallos < FALLOS_TOLERADOS) {
        this.temporizador = setTimeout(() => void this.consultar(id, gen), INTERVALO_MS)
        return
      }
      this.error.set(
        this.enProduccion
          ? 'Se perdió el contacto con la corrida. Recarga la página para ver cómo terminó.'
          : 'Se perdió el contacto con la API. ¿Sigue corriendo el backend?'
      )
      this.corrida.set(null)
    }
  }

  /**
   * Descarga el Excel con `fetch` y no con un enlace: en la nube la ruta pide
   * la clave en una cabecera, y un `<a href>` no puede mandarla.
   */
  protected async descargar(): Promise<void> {
    if (this.descargando()) return
    this.descargando.set(true)
    this.error.set('')
    try {
      const r = await this.pedir(this.urlExcel())
      if (!r.ok) {
        this.error.set(await this.motivo(r, 'No se pudo descargar el Excel.'))
        return
      }
      const nombre =
        /filename="?([^";]+)"?/.exec(r.headers.get('Content-Disposition') ?? '')?.[1] ??
        `Convocatorias_nuevas_${this.carpetaDescarga() || 'corrida'}.xlsx`
      const url = URL.createObjectURL(await r.blob())
      const a = document.createElement('a')
      a.href = url
      a.download = nombre
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch {
      this.error.set('No se pudo descargar el Excel. Intenta de nuevo.')
    } finally {
      this.descargando.set(false)
    }
  }
}
