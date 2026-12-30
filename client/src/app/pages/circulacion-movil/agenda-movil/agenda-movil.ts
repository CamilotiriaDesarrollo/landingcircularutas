import { ChangeDetectionStrategy, Component, computed, signal, type OnInit } from '@angular/core'
import { HojaInferior } from '@/components/hoja-inferior/hoja-inferior'
import {
  MESES,
  RUTA_FESTIVALES,
  coincideEstado,
  coincideMes,
  colorCategoria,
  diaCard,
  enlaceSeguro,
  esFechaPublicada,
  fechaLocal,
  mesCard,
  ordenarEventos,
  textoFecha,
  tipoFecha,
  type EstadoAgenda,
  type Festival,
} from '@/pages/mapa-circulacion/agenda-festivales/agenda-festivales.modelo'

interface Opcion {
  codigo: string
  nombre: string
  total: number
}

const POR_TANDA = 20

/**
 * Agenda de festivales en el teléfono. Las mismas reglas de fecha, tema y
 * territorio que la de escritorio (`agenda-festivales.modelo`), sin el mapa
 * por departamento: tarjetas en una columna, filtros en una hoja inferior y las
 * pestañas «Ya pasaron / Pendientes / Todos» en una barra al alcance del pulgar.
 *
 * Solo descarga `festivales2026.json`; los polígonos del DANE (2,3 MB) son del
 * mapa y aquí no se piden. Por eso los selectores de departamento y municipio
 * se arman con los territorios que aparecen en los propios festivales.
 */
@Component({
  selector: 'app-agenda-movil',
  imports: [HojaInferior],
  templateUrl: './agenda-movil.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AgendaMovil implements OnInit {
  protected readonly eventos = signal<Festival[]>([])
  protected readonly cargando = signal(true)
  protected readonly error = signal(false)
  protected readonly categoria = signal('Todas')
  protected readonly departamentoCodigo = signal('Todos')
  protected readonly municipioCodigo = signal('Todos')
  protected readonly mes = signal(0)
  protected readonly estadoAgenda = signal<EstadoAgenda>('pendientes')
  protected readonly eventoAbierto = signal<string | null>(null)
  protected readonly limite = signal(POR_TANDA)
  protected readonly filtrosAbiertos = signal(false)

  protected readonly MESES = MESES
  protected readonly color = colorCategoria
  protected readonly textoFecha = textoFecha
  protected readonly diaCard = diaCard
  protected readonly mesCard = mesCard
  protected readonly tipoFecha = tipoFecha
  protected readonly esFechaPublicada = esFechaPublicada
  protected readonly enlaceSeguro = enlaceSeguro

  protected readonly categorias = computed(() =>
    [...new Set(this.eventos().map(e => e.categoria))].sort((a, b) => a.localeCompare(b, 'es'))
  )

  /** Tema, mes y estado: la base sobre la que se cuentan los territorios. */
  private readonly baseFiltrados = computed(() => {
    const hoy = fechaLocal()
    return this.eventos().filter(
      e =>
        (this.categoria() === 'Todas' || e.categoria === this.categoria()) &&
        coincideMes(e, this.mes()) &&
        coincideEstado(e, this.estadoAgenda(), hoy)
    )
  })

  protected readonly resultados = computed(() => {
    const dep = this.departamentoCodigo()
    const mun = this.municipioCodigo()
    const lista = this.baseFiltrados()
      .filter(
        e =>
          (dep === 'Todos' ||
            (dep === 'Nacional' ? !e.departamentoCodigo : e.departamentoCodigo === dep)) &&
          (mun === 'Todos' ||
            (mun === 'sin-municipio' ? !e.municipioCodigo : e.municipioCodigo === mun))
      )
      .sort(ordenarEventos)
    return this.estadoAgenda() === 'pasados' ? lista.reverse() : lista
  })
  protected readonly visibles = computed(() => this.resultados().slice(0, this.limite()))

  private readonly nombresDepartamento = computed(() => {
    const nombres = new Map<string, string>()
    for (const e of this.eventos()) {
      if (e.departamentoCodigo && !nombres.has(e.departamentoCodigo)) {
        nombres.set(e.departamentoCodigo, e.departamento)
      }
    }
    return nombres
  })

  protected readonly departamentos = computed<Opcion[]>(() => {
    const conteo = new Map<string, number>()
    for (const e of this.baseFiltrados()) {
      const codigo = e.departamentoCodigo ?? 'Nacional'
      conteo.set(codigo, (conteo.get(codigo) ?? 0) + 1)
    }
    const opciones = [...this.nombresDepartamento()]
      .map(([codigo, nombre]) => ({ codigo, nombre, total: conteo.get(codigo) ?? 0 }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))
    const nacional = conteo.get('Nacional')
    if (nacional)
      opciones.push({
        codigo: 'Nacional',
        nombre: 'Nacional y varios territorios',
        total: nacional,
      })
    return opciones
  })

  protected readonly municipios = computed<Opcion[]>(() => {
    const dep = this.departamentoCodigo()
    if (dep === 'Todos' || dep === 'Nacional') return []
    const nombres = new Map<string, string>()
    for (const e of this.eventos()) {
      if (e.departamentoCodigo === dep && e.municipioCodigo && !nombres.has(e.municipioCodigo)) {
        nombres.set(e.municipioCodigo, e.municipio)
      }
    }
    const conteo = new Map<string, number>()
    for (const e of this.baseFiltrados()) {
      if (e.departamentoCodigo !== dep) continue
      const codigo = e.municipioCodigo ?? 'sin-municipio'
      conteo.set(codigo, (conteo.get(codigo) ?? 0) + 1)
    }
    const opciones = [...nombres]
      .map(([codigo, nombre]) => ({ codigo, nombre, total: conteo.get(codigo) ?? 0 }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))
    const sinMunicipio = conteo.get('sin-municipio')
    if (sinMunicipio)
      opciones.push({ codigo: 'sin-municipio', nombre: 'Sin municipio único', total: sinMunicipio })
    return opciones
  })

  protected nombreDepartamento(codigo: string): string {
    if (codigo === 'Nacional') return 'Nacional y varios territorios'
    return this.nombresDepartamento().get(codigo) ?? codigo
  }

  protected nombreMunicipio(codigo: string): string {
    if (codigo === 'sin-municipio') return 'Sin municipio único'
    return this.eventos().find(e => e.municipioCodigo === codigo)?.municipio ?? codigo
  }

  protected readonly estadoTexto = computed(() =>
    this.estadoAgenda() === 'pasados'
      ? 'Ya pasaron'
      : this.estadoAgenda() === 'pendientes'
        ? 'Pendientes del año'
        : 'Todo 2026'
  )

  protected readonly tituloResultados = computed(() => {
    const dep = this.departamentoCodigo()
    const mun = this.municipioCodigo()
    if (dep === 'Todos') {
      return this.estadoAgenda() === 'pasados'
        ? 'Festivales que ya pasaron'
        : this.estadoAgenda() === 'pendientes'
          ? 'Festivales por suceder'
          : 'Todos los festivales'
    }
    if (dep === 'Nacional') return 'Festivales de alcance nacional'
    if (mun === 'Todos') return `Festivales en ${this.nombreDepartamento(dep)}`
    if (mun === 'sin-municipio') return 'Festivales sin municipio único'
    return `Festivales en ${this.nombreMunicipio(mun)}`
  })

  /** Filtros activos, como fichas que se quitan con un toque. */
  protected readonly filtrosActivos = computed(() => {
    const activos: { clave: 'tema' | 'departamento' | 'municipio' | 'mes'; texto: string }[] = []
    if (this.categoria() !== 'Todas') activos.push({ clave: 'tema', texto: this.categoria() })
    if (this.departamentoCodigo() !== 'Todos') {
      activos.push({
        clave: 'departamento',
        texto: this.nombreDepartamento(this.departamentoCodigo()),
      })
    }
    if (this.municipioCodigo() !== 'Todos') {
      activos.push({ clave: 'municipio', texto: this.nombreMunicipio(this.municipioCodigo()) })
    }
    if (this.mes()) activos.push({ clave: 'mes', texto: MESES[this.mes() - 1] })
    return activos
  })

  async ngOnInit(): Promise<void> {
    try {
      const respuesta = await fetch(RUTA_FESTIVALES)
      if (!respuesta.ok) throw new Error(`HTTP ${respuesta.status}`)
      const datos = (await respuesta.json()) as { eventos: Festival[] }
      this.eventos.set(datos.eventos)
    } catch {
      this.error.set(true)
    } finally {
      this.cargando.set(false)
    }
  }

  // ── Acciones ─────────────────────────────────────────────────
  private reiniciarLista(): void {
    this.eventoAbierto.set(null)
    this.limite.set(POR_TANDA)
  }

  protected cambiarCategoria(valor: string): void {
    this.categoria.set(valor)
    this.reiniciarLista()
  }

  protected cambiarDepartamento(valor: string): void {
    this.departamentoCodigo.set(valor)
    this.municipioCodigo.set('Todos')
    this.reiniciarLista()
  }

  protected cambiarMunicipio(valor: string): void {
    this.municipioCodigo.set(valor)
    this.reiniciarLista()
  }

  protected cambiarMes(valor: number): void {
    this.mes.set(valor)
    this.reiniciarLista()
  }

  protected cambiarEstado(valor: EstadoAgenda): void {
    this.estadoAgenda.set(valor)
    this.reiniciarLista()
  }

  protected quitarFiltro(clave: 'tema' | 'departamento' | 'municipio' | 'mes'): void {
    if (clave === 'tema') this.cambiarCategoria('Todas')
    else if (clave === 'departamento') this.cambiarDepartamento('Todos')
    else if (clave === 'municipio') this.cambiarMunicipio('Todos')
    else this.cambiarMes(0)
  }

  /** Igual que en escritorio: también devuelve la pestaña a «Pendientes». */
  protected limpiar(): void {
    this.categoria.set('Todas')
    this.mes.set(0)
    this.estadoAgenda.set('pendientes')
    this.departamentoCodigo.set('Todos')
    this.municipioCodigo.set('Todos')
    this.reiniciarLista()
  }

  protected alternarEvento(id: string): void {
    this.eventoAbierto.update(actual => (actual === id ? null : id))
  }

  protected verMas(): void {
    this.limite.update(n => n + POR_TANDA)
  }
}
