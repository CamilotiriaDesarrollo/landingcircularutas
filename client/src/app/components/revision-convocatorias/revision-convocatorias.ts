import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  input,
  isDevMode,
  output,
  signal,
  viewChild,
  type OnDestroy,
  type OnInit,
} from '@angular/core'

/**
 * La revisión de convocatorias, en la página y no en un portátil.
 *
 * Antes, aprobar exigía descargar el Excel de cola, marcarlo y correr
 * `publicar` con Python: solo podía hacerlo quien programa, y en un mes se
 * decidieron 5 de 543 propuestas. Aquí el equipo marca Aprobar o Rechazar,
 * corrige región y país si hace falta y publica; la publicación corre en
 * GitHub Actions (publicar-revision.yml) con las mismas guardias de siempre, y
 * Vercel despliega lo aprobado.
 *
 * Vive dentro de `boton-buscar-convocatorias`, que es quien tiene la clave del
 * equipo. Si la API no tiene la ruta (la API .NET local), no se muestra.
 */

const INTERVALO_MS = isDevMode() ? 3000 : 10000
const FALLOS_TOLERADOS = 3
const POR_PAGINA = 40
/** El mismo tope que la función de Vercel y `revision.py`. */
const MAX_DECISIONES = 200
const REVISOR_GUARDADO = 'circulaturas.revisor'
const REVISOR_VALIDO = /^\p{L}[\p{L}\p{N} .'_-]{1,59}$/u
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']

interface Pendiente {
  hash: string
  corrida: string
  hoja: string
  nombre: string
  tipo: string
  pais: string
  region: string
  fecha_limite: string
  url: string
  descripcion: string
  fuente: string
  confianza: string
}

interface Cola {
  actualizado: string | null
  regiones: string[]
  paises: string[]
  items: Pendiente[]
}

type Veredicto = 'aprobada' | 'rechazada'

interface Decision {
  decision: Veredicto
  region: string
  pais: string
}

interface Publicacion {
  id: string
  estado: string
  mensaje?: string
  detalle?: string[]
  salida?: string[]
  enlace?: string
}

function leerRevisor(): string {
  try {
    return localStorage.getItem(REVISOR_GUARDADO) ?? ''
  } catch {
    return ''
  }
}

function guardarRevisor(nombre: string): void {
  try {
    localStorage.setItem(REVISOR_GUARDADO, nombre)
  } catch {
    /* sin almacenamiento se vuelve a escribir la próxima vez */
  }
}

/** `2026-11-12` → `12 nov 2026`. */
function fechaCorta(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso)
  return m ? `${Number(m[3])} ${MESES[Number(m[2]) - 1]} ${m[1]}` : iso
}

const sinTildes = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()

@Component({
  selector: 'app-revision-convocatorias',
  templateUrl: './revision-convocatorias.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RevisionConvocatorias implements OnInit, OnDestroy {
  /** La clave del equipo; vacía en local, donde la API .NET no la pide. */
  readonly clave = input('')
  /** La API respondió 401: el padre vuelve a pedir la clave. */
  readonly claveRechazada = output<void>()

  private readonly dialogo = viewChild<ElementRef<HTMLDialogElement>>('dialogo')

  protected readonly cola = signal<Cola | null>(null)
  protected readonly cargando = signal(false)
  protected readonly decisiones = signal<Record<string, Decision>>({})
  protected readonly revisor = signal(leerRevisor())
  protected readonly busqueda = signal('')
  protected readonly limite = signal(POR_PAGINA)
  protected readonly error = signal('')
  protected readonly publicacion = signal<Publicacion | null>(null)
  protected readonly enviando = signal(false)

  private temporizador: ReturnType<typeof setTimeout> | null = null
  private fallos = 0
  private destruido = false

  protected readonly fechaCorta = fechaCorta

  protected readonly total = computed(() => this.cola()?.items.length ?? 0)

  protected readonly filtrados = computed(() => {
    const items = this.cola()?.items ?? []
    const q = sinTildes(this.busqueda().trim())
    if (!q) return items
    return items.filter(i =>
      sinTildes(`${i.nombre} ${i.pais} ${i.region} ${i.fuente} ${i.tipo}`).includes(q)
    )
  })

  protected readonly visibles = computed(() => this.filtrados().slice(0, this.limite()))

  protected readonly cuentas = computed(() => {
    const ds = Object.values(this.decisiones())
    return {
      aprobadas: ds.filter(d => d.decision === 'aprobada').length,
      rechazadas: ds.filter(d => d.decision === 'rechazada').length,
    }
  })

  protected readonly publicando = computed(() => {
    const p = this.publicacion()
    return this.enviando() || (p !== null && !['terminada', 'fallida'].includes(p.estado))
  })

  /** Por qué no se puede publicar todavía; vacío si se puede. */
  protected readonly falta = computed(() => {
    const cola = this.cola()
    const ds = this.decisiones()
    const n = Object.keys(ds).length
    if (n === 0) return 'Marca al menos una convocatoria.'
    if (n > MAX_DECISIONES) return `Son ${n}: publica como máximo ${MAX_DECISIONES} de una vez.`
    if (!REVISOR_VALIDO.test(this.revisor().trim())) return 'Escribe quién revisa.'
    const regiones = new Set(cola?.regiones ?? [])
    const sinRegion = Object.values(ds).filter(
      d => d.decision === 'aprobada' && !regiones.has(d.region)
    ).length
    if (sinRegion) {
      return sinRegion === 1
        ? 'Una aprobada no tiene región: elígela.'
        : `${sinRegion} aprobadas no tienen región: elígela.`
    }
    return ''
  })

  ngOnInit(): void {
    void this.cargar()
  }

  ngOnDestroy(): void {
    this.destruido = true
    if (this.temporizador !== null) clearTimeout(this.temporizador)
  }

  private pedir(ruta: string, init: RequestInit = {}): Promise<Response> {
    const clave = this.clave()
    const headers: Record<string, string> = clave ? { 'X-Clave-Equipo': clave } : {}
    if (init.body) headers['Content-Type'] = 'application/json'
    return fetch(ruta, { ...init, headers })
  }

  private async motivo(r: Response, porDefecto: string): Promise<string> {
    if (r.status === 401) {
      this.claveRechazada.emit()
      return 'Escribe la clave del equipo.'
    }
    try {
      return ((await r.json()) as { mensaje?: string }).mensaje || porDefecto
    } catch {
      return porDefecto
    }
  }

  /** Sin la ruta (la API .NET local) el componente simplemente no aparece. */
  protected async cargar(): Promise<void> {
    this.cargando.set(true)
    try {
      const r = await this.pedir('/api/internacional/pendientes')
      if (r.status === 401) {
        this.claveRechazada.emit()
        return
      }
      if (!r.ok) {
        if (this.cola() !== null) this.error.set(await this.motivo(r, 'No se pudo cargar la cola.'))
        return
      }
      const cola = (await r.json()) as Cola
      this.cola.set(cola)
      // Lo marcado que ya no está en la cola (lo decidió otra persona) se suelta.
      const vigentes = new Set(cola.items.map(i => i.hash))
      this.decisiones.update(ds =>
        Object.fromEntries(Object.entries(ds).filter(([h]) => vigentes.has(h)))
      )
    } catch {
      /* sin red el botón no aparece; el resto de la página sigue */
    } finally {
      this.cargando.set(false)
    }
  }

  protected abrir(): void {
    this.error.set('')
    if (this.publicacion()?.estado === 'terminada') this.publicacion.set(null)
    this.dialogo()?.nativeElement.showModal()
    void this.cargar()
  }

  protected cerrar(): void {
    this.dialogo()?.nativeElement.close()
  }

  /** Un clic en el fondo oscuro cierra; uno dentro del panel, no. */
  protected clicEnDialogo(evento: MouseEvent): void {
    if (evento.target === this.dialogo()?.nativeElement) this.cerrar()
  }

  protected decisionDe(hash: string): Decision | undefined {
    return this.decisiones()[hash]
  }

  /** Marca o desmarca: pulsar otra vez la misma decisión la quita. */
  protected marcar(item: Pendiente, veredicto: Veredicto): void {
    this.decisiones.update(ds => {
      const copia = { ...ds }
      if (copia[item.hash]?.decision === veredicto) delete copia[item.hash]
      else {
        copia[item.hash] = {
          decision: veredicto,
          region: copia[item.hash]?.region ?? item.region,
          pais: copia[item.hash]?.pais ?? item.pais,
        }
      }
      return copia
    })
  }

  protected corregir(hash: string, campo: 'region' | 'pais', valor: string): void {
    this.decisiones.update(ds =>
      ds[hash] ? { ...ds, [hash]: { ...ds[hash], [campo]: valor } } : ds
    )
  }

  /** El país del scraper puede no estar en el catálogo: entonces el desplegable empieza vacío. */
  protected enCatalogo(lista: string[] | undefined, valor: string): boolean {
    return (lista ?? []).includes(valor)
  }

  protected escribirRevisor(valor: string): void {
    this.revisor.set(valor)
    guardarRevisor(valor.trim())
  }

  protected buscar(valor: string): void {
    this.busqueda.set(valor)
    this.limite.set(POR_PAGINA)
  }

  protected verMas(): void {
    this.limite.update(n => n + POR_PAGINA)
  }

  protected hojaCorta(hoja: string): string {
    return hoja.startsWith('Circula') ? 'Circulación' : 'Movilidad'
  }

  protected async publicar(): Promise<void> {
    if (this.falta() || this.publicando()) return
    this.enviando.set(true)
    this.error.set('')
    this.publicacion.set(null)
    const cola = this.cola()
    const porHash = new Map((cola?.items ?? []).map(i => [i.hash, i]))
    const decisiones = Object.entries(this.decisiones()).map(([hash, d]) => {
      const item = porHash.get(hash)
      const cuerpo: Record<string, string> = { hash, decision: d.decision }
      // Solo se mandan las correcciones: lo que el scraper ya traía bien no viaja.
      if (d.decision === 'aprobada') {
        if (d.region && d.region !== item?.region) cuerpo['region'] = d.region
        if (d.pais && d.pais !== item?.pais) cuerpo['pais'] = d.pais
      }
      return cuerpo
    })
    try {
      const r = await this.pedir('/api/internacional/revision', {
        method: 'POST',
        body: JSON.stringify({ revisor: this.revisor().trim(), decisiones }),
      })
      if (!r.ok) {
        this.error.set(await this.motivo(r, 'No se pudo enviar la revisión.'))
        return
      }
      const datos = (await r.json()) as Publicacion
      this.publicacion.set(datos)
      this.seguir(datos.id)
    } catch {
      this.error.set('No se pudo enviar la revisión. Intenta de nuevo en un momento.')
    } finally {
      this.enviando.set(false)
    }
  }

  private seguir(id: string): void {
    this.fallos = 0
    this.temporizador = setTimeout(() => void this.consultar(id), INTERVALO_MS)
  }

  private async consultar(id: string): Promise<void> {
    if (this.destruido) return
    try {
      const r = await this.pedir(`/api/internacional/revision/${id}`)
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      const datos = (await r.json()) as Publicacion
      if (this.destruido) return
      this.fallos = 0
      this.publicacion.set(datos)
      if (datos.estado === 'terminada') {
        this.decisiones.set({})
        void this.cargar()
      } else if (datos.estado !== 'fallida') {
        this.temporizador = setTimeout(() => void this.consultar(id), INTERVALO_MS)
      }
    } catch {
      if (this.destruido) return
      if (++this.fallos < FALLOS_TOLERADOS) {
        this.temporizador = setTimeout(() => void this.consultar(id), INTERVALO_MS)
        return
      }
      this.publicacion.set(null)
      this.error.set('Se perdió el contacto con la publicación. Recarga para ver cómo terminó.')
    }
  }

  protected ultimaLinea(p: Publicacion): string {
    const s = p.salida ?? []
    return s.length ? s[s.length - 1] : 'Enviando…'
  }
}
