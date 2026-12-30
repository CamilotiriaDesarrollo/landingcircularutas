import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  HostListener,
  afterNextRender,
  computed,
  inject,
  signal,
  viewChild,
  type WritableSignal,
} from '@angular/core'
import { NgTemplateOutlet } from '@angular/common'
import {
  ALCANCES,
  DISCIPLINAS,
  SITIOS,
  TIPOS,
  type SitioBanco,
  type Disciplina,
} from '@/data/bancoConocimiento'
import { Pantalla } from '@/services/pantalla'

/**
 * Banco de conocimiento internacional: los sitios de referencia del mundo para
 * quien crea.
 *
 * Es la cara pública de lo que el sistema vigila, y está pensada para el
 * ciudadano artista, no para quien opera el scraper: cada tarjeta dice qué es
 * el sitio y qué se puede consultar en él, con su logo y el color de su
 * disciplina. Nada de cómo se lee cada sitio (tipo de acceso, estado, cifras de la
 * última corrida) llega hasta aquí; eso vive en el Excel de la corrida.
 *
 * El catálogo es estático (lo genera `fuentes-front` en el scraper) y la
 * sección no hace ninguna petición. En producción el front es estático y no
 * hay backend: depender de uno aquí era una falla esperando a ocurrir, y la
 * versión anterior tenía que tragarse en silencio el error de red.
 *
 * El filtro es el mismo gesto que el de las convocatorias de arriba —listas
 * desplegables dentro de una píldora— más una sola caja de palabra clave que
 * busca en todo lo que dice la tarjeta.
 */

/** Tarjetas que se pintan antes de calcular las columnas (la primera vez). */
const PAGINA_INICIAL = 24

/**
 * Cuántas filas suma cada tanda. Se pide en FILAS y no en tarjetas porque el
 * número de columnas cambia con la pantalla (de 1 en un teléfono a 7 en un
 * monitor ancho): con una tanda fija de 24, a 5 columnas la última fila
 * quedaba a medias, y «Ver más» la completaba, así que el borde de lo
 * pintado nunca caía en un renglón entero. En un teléfono cada fila es una
 * sola tarjeta baja, por eso suma más filas.
 */
const filasPorTanda = (columnas: number): number => (columnas >= 3 ? 6 : columnas === 2 ? 8 : 10)

/** Minúsculas y sin tildes: «musica» tiene que encontrar «Música». */
const normalizar = (s: string): string => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

const ETIQUETA_TIPO = new Map<string, string>(TIPOS.map(t => [t.id, t.label]))
const ETIQUETA_DISCIPLINA = new Map<string, string>(DISCIPLINAS.map(d => [d.id, d.label]))

// Los mismos tonos temáticos de la agenda de festivales, extendidos a las
// disciplinas que aquí aparecen como diseño y patrimonio.
const COLOR_DISCIPLINA: Record<Disciplina, string> = {
  danza: '#b2389a',
  teatro: '#7b45e2',
  musica: '#e02c79',
  cine: '#6554d7',
  'artes-visuales': '#00918b',
  literatura: '#099fe5',
  diseno: '#d18d00',
  patrimonio: '#c65b16',
}
const COLOR_MULTIDISCIPLINAR = '#4b3c89'

interface Tarjeta extends SitioBanco {
  tipoEtiqueta: string
  /** Primera letra del nombre: lo que se pinta cuando el sitio no tiene logo. */
  inicial: string
  /** Todo lo que se puede buscar de este sitio, ya normalizado. */
  busqueda: string
}

const TARJETAS: Tarjeta[] = SITIOS.map(s => {
  const tipoEtiqueta = ETIQUETA_TIPO.get(s.tipo) ?? ''
  const disciplinasEtiqueta = s.disciplinas.map(d => ETIQUETA_DISCIPLINA.get(d) ?? '').join(', ')
  return {
    ...s,
    tipoEtiqueta,
    inicial: (s.nombre.match(/\p{L}/u)?.[0] ?? '?').toUpperCase(),
    busqueda: normalizar(
      [
        s.nombre,
        s.descripcion,
        s.pais,
        s.dominio,
        tipoEtiqueta,
        disciplinasEtiqueta,
        s.idioma,
        // Quien busca «español» quiere los sitios que se leen en español, aunque
        // la tarjeta no diga esa palabra.
        s.enEspanol ? 'español' : '',
      ].join(' ')
    ),
  }
})

/** Las cuatro listas desplegables. La palabra clave es aparte. */
type Dimension = 'tipo' | 'disciplina' | 'pais' | 'idioma'

interface Filtros {
  /** Palabra clave, ya normalizada. */
  q: string
  tipo: string
  disciplina: string
  pais: string
  idioma: string
}

/**
 * Valor de la lista de idiomas que no es un idioma sino «se puede leer en
 * español». Cubre los sitios que ya están en español y los que tienen versión,
 * que es lo que a quien crea desde Colombia le importa.
 */
const EN_ESPANOL = 'en-espanol'

/** ¿La tarjeta cumple la palabra clave y las cuatro listas? Cada palabra buscada debe aparecer. */
function pasa(t: Tarjeta, f: Filtros): boolean {
  if (f.tipo && t.tipo !== f.tipo) return false
  if (f.disciplina && !t.disciplinas.some(d => d === f.disciplina)) return false
  if (f.pais && t.pais !== f.pais) return false
  if (f.idioma === EN_ESPANOL) {
    if (!t.enEspanol) return false
  } else if (f.idioma && t.idioma !== f.idioma) {
    return false
  }
  return !f.q || f.q.split(' ').every(palabra => t.busqueda.includes(palabra))
}

function contar(f: Filtros): number {
  let n = 0
  for (const t of TARJETAS) if (pasa(t, f)) n++
  return n
}

/** Una opción de una lista, con cuántos sitios traería al elegirla. */
interface Opcion {
  valor: string
  etiqueta: string
  conteo: number
}

/** Un bloque de opciones; con título se pinta como `<optgroup>`, sin él, suelto. */
interface Grupo {
  titulo: string
  opciones: Opcion[]
}

/** Una lista desplegable lista para pintar. */
interface Selector {
  dim: Dimension
  /** Lo que dice la lista cerrada y sin elegir, como «País» o «Modalidad» arriba. */
  titulo: string
  valor: string
  grupos: Grupo[]
}

const alfabetico = (a: string, b: string): number => a.localeCompare(b, 'es')

const unicos = (valores: string[]): string[] => [...new Set(valores.filter(Boolean))]

const ES_ALCANCE = new Set<string>(ALCANCES)
const PAISES = unicos(TARJETAS.map(t => t.pais))
/** En el orden en que los escribió quien armó el catálogo: de lo más amplio a lo más acotado. */
const LISTA_ALCANCES = ALCANCES.filter(a => PAISES.includes(a))
const LISTA_PAISES = PAISES.filter(p => !ES_ALCANCE.has(p)).sort(alfabetico)
/** «Español» no está: lo cubre «En español», que además trae los sitios con versión traducida. */
const LISTA_IDIOMAS = unicos(TARJETAS.map(t => t.idioma))
  .filter(i => i !== 'Español')
  .sort(alfabetico)

@Component({
  selector: 'app-banco-conocimiento',
  templateUrl: './banco-conocimiento.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgTemplateOutlet],
})
export class BancoConocimiento {
  private readonly destroyRef = inject(DestroyRef)
  private readonly grilla = viewChild<ElementRef<HTMLElement>>('grilla')
  private readonly filtroDisciplina = viewChild<ElementRef<HTMLDivElement>>('filtroDisciplina')

  /** Lo que se cuenta en la cabecera: del catálogo, no escrito a mano, para que no se desfase. */
  protected readonly cifras = {
    sitios: TARJETAS.length,
    paises: LISTA_PAISES.length,
    enEspanol: TARJETAS.filter(t => t.enEspanol).length,
  }

  protected readonly query = signal('')
  protected readonly tipo = signal('')
  protected readonly disciplina = signal('')
  protected readonly disciplinaAbierta = signal(false)
  protected readonly pais = signal('')
  protected readonly idioma = signal('')

  /** Teléfono: la palabra clave queda a la vista y las listas se pliegan
   *  bajo un botón «Filtros». En escritorio la barra no cambia. */
  protected readonly esMovil = inject(Pantalla).esMovil
  protected readonly listasAbiertas = signal(false)
  protected readonly listasActivas = computed(
    () => [this.tipo(), this.disciplina(), this.pais(), this.idioma()].filter(Boolean).length
  )

  /** Tandas pintadas; el tamaño de cada una sale de las columnas que caben. */
  private readonly tandas = signal(1)
  /** Columnas de la grilla, medidas del navegador. 0 hasta que se pintó la primera vez. */
  private readonly columnas = signal(0)

  private readonly listas: Record<Dimension, WritableSignal<string>> = {
    tipo: this.tipo,
    disciplina: this.disciplina,
    pais: this.pais,
    idioma: this.idioma,
  }

  private readonly consulta = computed(() => normalizar(this.query()).trim().replace(/\s+/g, ' '))

  private readonly filtros = computed<Filtros>(() => ({
    q: this.consulta(),
    tipo: this.tipo(),
    disciplina: this.disciplina(),
    pais: this.pais(),
    idioma: this.idioma(),
  }))

  protected readonly totalSinDisciplina = computed(() =>
    contar({ ...this.filtros(), disciplina: '' })
  )

  /**
   * Cada lista cuenta contra TODO lo demás (la palabra clave y las otras tres
   * listas), no contra el catálogo entero. Con cuentas fijas, «Danza (12)»
   * aparecía junto a «Becas» elegido aunque ninguna beca fuera de danza, y al
   * elegirlo daba cero resultados: una opción que promete 12 y entrega 0
   * parece la página rota. Las opciones sin resultados se quedan, apagadas,
   * para que la lista no cambie de forma al filtrar.
   */
  protected readonly selectores = computed<Selector[]>(() => {
    const f = this.filtros()
    const opciones = (dim: Dimension, lista: { valor: string; etiqueta: string }[]): Opcion[] =>
      lista.map(o => ({ ...o, conteo: contar({ ...f, [dim]: o.valor }) }))
    const lista = (valores: string[]) => valores.map(v => ({ valor: v, etiqueta: v }))
    return [
      {
        dim: 'disciplina',
        titulo: 'Disciplina',
        valor: f.disciplina,
        grupos: [
          {
            titulo: '',
            opciones: opciones(
              'disciplina',
              DISCIPLINAS.map(d => ({ valor: d.id, etiqueta: d.label }))
            ),
          },
        ],
      },
      {
        dim: 'tipo',
        titulo: 'Tipo de sitio',
        valor: f.tipo,
        grupos: [
          {
            titulo: '',
            opciones: opciones(
              'tipo',
              TIPOS.map(t => ({ valor: t.id, etiqueta: t.label }))
            ),
          },
        ],
      },
      {
        dim: 'pais',
        titulo: 'País',
        valor: f.pais,
        grupos: [
          { titulo: 'Alcance', opciones: opciones('pais', lista(LISTA_ALCANCES)) },
          { titulo: 'Países', opciones: opciones('pais', lista(LISTA_PAISES)) },
        ],
      },
      {
        dim: 'idioma',
        titulo: 'Idioma',
        valor: f.idioma,
        grupos: [
          {
            titulo: '',
            opciones: opciones('idioma', [
              { valor: EN_ESPANOL, etiqueta: 'En español' },
              ...lista(LISTA_IDIOMAS),
            ]),
          },
        ],
      },
    ]
  })

  protected readonly hayFiltros = computed(() => {
    const f = this.filtros()
    return f.q !== '' || f.tipo !== '' || f.disciplina !== '' || f.pais !== '' || f.idioma !== ''
  })

  protected readonly filtradas = computed(() => {
    const lista = TARJETAS.filter(t => pasa(t, this.filtros()))
    // Sin filtros, los portales de convocatorias van primero —son por donde
    // conviene empezar— y el resto se mezcla por nombre, que es como viene. Se
    // probó agrupar por tipo y la primera pantalla eran 19 becas seguidas: una
    // pared de lo mismo, justo lo contrario de lo que enseña un banco variado.
    // `sort` es estable, así que el orden alfabético se conserva dentro de cada grupo.
    return this.hayFiltros()
      ? lista
      : [...lista].sort((a, b) => Number(b.tipo === 'portales') - Number(a.tipo === 'portales'))
  })

  /** Tarjetas por tanda: filas enteras a las columnas que hay. */
  private readonly pagina = computed(() => {
    const c = this.columnas()
    return c ? c * filasPorTanda(c) : PAGINA_INICIAL
  })

  protected readonly visibles = computed(() =>
    this.filtradas().slice(0, this.tandas() * this.pagina())
  )
  protected readonly restantes = computed(() =>
    Math.max(0, this.filtradas().length - this.tandas() * this.pagina())
  )

  /** Cuánto suma el botón: la tanda siguiente, o lo que quede si es menos. */
  protected readonly siguienteTanda = computed(() => Math.min(this.pagina(), this.restantes()))

  constructor() {
    // Las columnas las decide el CSS (`auto-fill`); se leen de la grilla ya
    // pintada y se vuelven a leer si la ventana cambia (girar el teléfono).
    afterNextRender(() => {
      const grilla = this.grilla()?.nativeElement
      if (!grilla || typeof ResizeObserver === 'undefined') return
      const medir = (): void => {
        const n = getComputedStyle(grilla)
          .gridTemplateColumns.split(' ')
          .filter(c => c.endsWith('px')).length
        if (n) this.columnas.set(n)
      }
      const observador = new ResizeObserver(medir)
      observador.observe(grilla)
      this.destroyRef.onDestroy(() => observador.disconnect())
      medir()
    })
  }

  protected buscar(valor: string): void {
    this.query.set(valor)
    this.tandas.set(1)
  }

  protected colorDisciplina(id: string): string {
    return COLOR_DISCIPLINA[id as Disciplina] ?? COLOR_MULTIDISCIPLINAR
  }

  protected etiquetaDisciplinaActual(): string {
    return ETIQUETA_DISCIPLINA.get(this.disciplina()) ?? 'Disciplina'
  }

  private disciplinaVisual(sitio: SitioBanco): Disciplina | null {
    const elegida = this.disciplina() as Disciplina
    if (sitio.disciplinas.includes(elegida)) return elegida
    return sitio.disciplinas[0] ?? null
  }

  protected colorTarjeta(sitio: SitioBanco): string {
    return this.colorDisciplina(this.disciplinaVisual(sitio) ?? '')
  }

  protected etiquetaTarjeta(sitio: SitioBanco): string {
    return ETIQUETA_DISCIPLINA.get(this.disciplinaVisual(sitio) ?? '') ?? 'Multidisciplinar'
  }

  protected elegirDisciplina(valor: string): void {
    this.disciplina.set(valor)
    this.disciplinaAbierta.set(false)
    this.tandas.set(1)
  }

  protected cerrarDisciplinaPorTeclado(): void {
    this.disciplinaAbierta.set(false)
    this.filtroDisciplina()?.nativeElement.querySelector<HTMLButtonElement>('.bco-disciplina__trigger')?.focus()
  }

  @HostListener('document:pointerdown', ['$event'])
  protected cerrarDisciplinaFuera(evento: PointerEvent): void {
    const filtro = this.filtroDisciplina()?.nativeElement
    if (filtro && !filtro.contains(evento.target as Node)) this.disciplinaAbierta.set(false)
  }

  protected elegir(dim: Dimension, evento: Event): void {
    this.listas[dim].set((evento.target as HTMLSelectElement).value)
    this.tandas.set(1)
  }

  protected verMas(): void {
    this.tandas.update(n => n + 1)
  }

  protected limpiar(): void {
    this.query.set('')
    for (const lista of Object.values(this.listas)) lista.set('')
    this.tandas.set(1)
  }
}
