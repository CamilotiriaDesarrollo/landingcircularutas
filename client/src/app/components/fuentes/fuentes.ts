import { ChangeDetectionStrategy, Component, computed, signal } from '@angular/core'
import { FUENTES, type FuenteCatalogo } from '@/data/fuentes'

/**
 * Las fuentes que vigila el scraper, abiertas al público.
 *
 * El catálogo es estático (se volca de los YAML del scraper) y las cifras de
 * la última corrida se piden a la API. La sección NO depende de esa llamada:
 * en producción el front es estático y no hay backend, así que si el fetch
 * falla simplemente no se pintan los números. Un error de red aquí no es algo
 * que el visitante deba ver ni resolver.
 *
 * El enlace de cada fuente apunta al listado que lee el scraper, no a la raíz
 * del sitio: es la página donde la persona va a encontrar lo mismo que ve el
 * sistema, que es de lo que se trata el seguimiento.
 */

/** Tope de fuentes de nivel B que se pintan antes de pedir «ver todas». */
const LIMITE_B = 60

/**
 * Nombres legibles de cada tipo de acceso. El orden de las claves es el de los
 * chips del filtro: de lo más automatizado a lo que no se puede leer.
 */
const ETIQUETAS_ACCESO: Record<string, string> = {
  html: 'HTML',
  feed: 'RSS',
  wpjson: 'WordPress',
  api: 'API',
  sitemap: 'Sitemap',
  desconocido: 'Sin determinar',
  no_vigilable: 'No vigilable',
}

const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']

/** Una fuente dentro de `GET /api/internacional/fuentes`. */
interface FuenteCorrida {
  id: string
  encontrados: number
  nuevos: number
  descartados: number
  error: string
  sinCambios: boolean
  paraRevisar: boolean
}

interface RespuestaFuentes {
  /** Carpeta de la corrida, p. ej. `2026-10-22_1209`. */
  corrida: string
  fecha: string
  fuentes: FuenteCorrida[]
}

type FiltroNivel = 'todos' | 'A' | 'B'

/** Chip del filtro por tipo de acceso, con cuántas fuentes tiene cada uno. */
interface ChipAcceso {
  id: string
  label: string
  conteo: number
}

/** Lo común a las dos vistas: lo que sale del catálogo más lo de la corrida. */
interface FuenteVista {
  id: string
  nombre: string
  /** Vacío cuando coincide con el nombre, para no repetirlo en pantalla. */
  dominio: string
  url: string
  vigilable: boolean
  activa: boolean
  motivo: string
  aria: string
  paraRevisar: boolean
  nuevos: number
}

interface TarjetaA extends FuenteVista {
  idioma: string
  destino: string
  acceso: string
  /** La corrida trajo datos de esta fuente: sin esto no se pintan cifras. */
  conCifras: boolean
  encontrados: number
  /** El sitio no respondió en la última corrida. */
  conError: boolean
  /**
   * El sitio contestó que no ha cambiado (HTTP 304), así que no se descargó
   * nada y las cifras vienen en cero. Sin distinguirlo, 5 de los 20 portales
   * de la corrida 2026-10-22_1209 —On the Move, Artist Communities, Ibermuseos,
   * SEGIB y Aerowaves— decían «0 items», que en una página pública se lee como
   * «este portal no publica convocatorias».
   */
  sinCambios: boolean
}

const TOTAL_A = FUENTES.filter(f => f.nivel === 'A').length
const TOTAL_B = FUENTES.filter(f => f.nivel === 'B').length
const TOTAL_NO_VIGILABLES = FUENTES.filter(f => f.acceso === 'no_vigilable').length

@Component({
  selector: 'app-fuentes',
  templateUrl: './fuentes.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Fuentes {
  protected readonly total = FUENTES.length
  protected readonly totalA = TOTAL_A
  protected readonly totalB = TOTAL_B
  protected readonly totalNoVigilables = TOTAL_NO_VIGILABLES

  protected readonly query = signal('')
  protected readonly nivel = signal<FiltroNivel>('todos')
  protected readonly acceso = signal('todos')
  protected readonly verTodasB = signal(false)

  private readonly corrida = signal<RespuestaFuentes | null>(null)

  /** Cifras de la corrida indexadas por id, que es como las busca la vista. */
  private readonly cifras = computed(() => {
    const porId = new Map<string, FuenteCorrida>()
    for (const f of this.corrida()?.fuentes ?? []) porId.set(f.id, f)
    return porId
  })

  /**
   * `2026-10-22_1209` → `22 oct, 12:09`. Se lee de la carpeta y no del campo
   * `fecha` por lo mismo que en el botón de buscar: la carpeta ya viene en
   * hora local de la corrida y no hay que convertir zonas.
   */
  protected readonly fechaCorrida = computed(() => {
    const carpeta = this.corrida()?.corrida ?? ''
    const m = /^(\d{4})-(\d{2})-(\d{2})_(\d{2})(\d{2})$/.exec(carpeta)
    if (!m) return carpeta
    return `${Number(m[3])} ${MESES[Number(m[2]) - 1]}, ${m[4]}:${m[5]}`
  })

  /**
   * Los chips cuentan dentro del nivel que esté activo, no sobre el catálogo
   * entero. Siendo constante anunciaban «Sitemap 32» con «Portales»
   * seleccionado —los 32 son todos de nivel B— y al pulsarlos daban cero
   * resultados: un chip que promete 32 y entrega 0 parece la página rota.
   * Por eso un chip sin fuentes en el nivel activo desaparece.
   */
  protected readonly chipsAcceso = computed<ChipAcceso[]>(() => {
    const nivel = this.nivel()
    const enNivel = nivel === 'todos' ? FUENTES : FUENTES.filter(f => f.nivel === nivel)
    return Object.keys(ETIQUETAS_ACCESO)
      .map(id => ({
        id,
        label: ETIQUETAS_ACCESO[id],
        conteo: enNivel.filter(f => f.acceso === id).length,
      }))
      .filter(c => c.conteo > 0)
  })

  protected readonly filtradas = computed(() => {
    const q = this.query().trim().toLowerCase()
    const nivel = this.nivel()
    const acceso = this.acceso()
    return FUENTES.filter(f => {
      if (nivel !== 'todos' && f.nivel !== nivel) return false
      if (acceso !== 'todos' && f.acceso !== acceso) return false
      // Solo nombre y dominio: buscar también en el motivo haría que escribir
      // «formulario» devolviera medio catálogo sin que se vea por qué.
      if (q && !`${f.nombre} ${f.dominio}`.toLowerCase().includes(q)) return false
      return true
    })
  })

  protected readonly tarjetasA = computed<TarjetaA[]>(() =>
    this.filtradas()
      .filter(f => f.nivel === 'A')
      .map(f => {
        const c = this.cifras().get(f.id)
        const conError = (c?.error ?? '') !== ''
        const sinCambios = c?.sinCambios === true
        return {
          ...this.aVista(f, c),
          idioma: f.idioma,
          destino: f.destino,
          acceso: ETIQUETAS_ACCESO[f.acceso] ?? f.acceso,
          // Ni con error ni con 304 hay cifras que enseñar: en los dos casos
          // vienen en cero y pintarlas diría «0 items», que se lee como «este
          // portal no publica nada» en vez de «no se descargó nada».
          conCifras: c !== undefined && !conError && !sinCambios,
          encontrados: c?.encontrados ?? 0,
          conError,
          sinCambios,
        }
      })
  )

  private readonly todasB = computed<FuenteVista[]>(() =>
    this.filtradas()
      .filter(f => f.nivel === 'B')
      .map(f => this.aVista(f, this.cifras().get(f.id)))
  )

  protected readonly celdasB = computed(() =>
    this.verTodasB() ? this.todasB() : this.todasB().slice(0, LIMITE_B)
  )

  /** Cuántas de nivel B quedan sin pintar: es la etiqueta del botón de «ver todas». */
  protected readonly ocultasB = computed(() => Math.max(0, this.todasB().length - LIMITE_B))

  protected readonly hayFiltros = computed(
    () => this.query().trim() !== '' || this.nivel() !== 'todos' || this.acceso() !== 'todos'
  )

  constructor() {
    void this.cargarCorrida()
  }

  /**
   * Sin backend esto no encuentra nada, y en Vercel la ruta cae en el index y
   * ni siquiera es JSON. Los dos casos terminan igual: la sección se queda con
   * el catálogo y sin cifras. No hay error que mostrar.
   */
  private async cargarCorrida(): Promise<void> {
    try {
      const r = await fetch('/api/internacional/fuentes')
      if (!r.ok) return
      const datos = (await r.json()) as RespuestaFuentes
      if (!Array.isArray(datos.fuentes)) return
      this.corrida.set(datos)
    } catch {
      /* la sección vive del catálogo estático */
    }
  }

  private aVista(f: FuenteCatalogo, c: FuenteCorrida | undefined): FuenteVista {
    const vigilable = f.acceso !== 'no_vigilable'
    const dominio = f.dominio === f.nombre ? '' : f.dominio
    return {
      id: f.id,
      nombre: f.nombre,
      dominio,
      url: f.url,
      vigilable,
      activa: f.activa,
      // El motivo solo explica por qué una fuente NO se vigila; en las que sí
      // se vigilan es un resto del sondeo. 63 de las 190 de nivel B lo traen
      // aun siendo vigilables, y 25 de esos son volcados crudos de
      // excepciones de Python: el tooltip público de agoracivica-cat decía
      // «SSLError: HTTPSConnectionPool(host='agoracivica.cat', port=443)…».
      motivo: vigilable && f.activa ? '' : f.motivo,
      // Con el dominio ya suprimido: si el nombre se derivó del dominio y
      // coinciden, el lector de pantalla decía «resartis.org — resartis.org».
      aria: dominio
        ? `${f.nombre} — ${dominio} (se abre en una pestaña nueva)`
        : `${f.nombre} (se abre en una pestaña nueva)`,
      // Una fuente que el scraper no lee nunca queda «para revisar»: lo que
      // marcara la corrida sobre ella sería ruido en la tarjeta.
      paraRevisar: vigilable && c?.paraRevisar === true,
      nuevos: c?.nuevos ?? 0,
    }
  }

  protected buscar(valor: string): void {
    this.query.set(valor)
  }

  protected elegirNivel(valor: FiltroNivel): void {
    this.nivel.set(valor)
    // El chip de acceso que estuviera activo puede no existir en el nivel
    // nuevo —«Sitemap» solo lo tiene el B—, y entonces desaparece de la barra
    // mientras sigue filtrando: la grilla se queda vacía sin nada que lo
    // explique ni que pulsar para deshacerlo.
    if (!this.chipsAcceso().some(c => c.id === this.acceso())) {
      this.acceso.set('todos')
    }
  }

  protected elegirAcceso(valor: string): void {
    this.acceso.set(valor)
  }

  protected alternarVerTodasB(): void {
    this.verTodasB.update(v => !v)
  }

  protected limpiar(): void {
    this.query.set('')
    this.nivel.set('todos')
    this.acceso.set('todos')
  }
}
