import { ChangeDetectionStrategy, Component, computed, signal } from '@angular/core'
import {
  CATEGORIAS,
  DIRECCIONES,
  iniciativas,
  type Categoria,
  type CategoriaId,
} from '@/data/iniciativas'

type Filtro = CategoriaId | 'todos'

const catById = new Map<CategoriaId, Categoria>(
  CATEGORIAS.map((c): [CategoriaId, Categoria] => [c.id, c])
)
const PAGE_SIZE = 8

/** Chip de temática con su conteo: el dataset es estático, se calcula una vez. */
interface Chip {
  id: CategoriaId
  labelNav: string
  color: string
  icono: string
  conteo: number
}

const CHIPS: Chip[] = CATEGORIAS.map(c => ({
  id: c.id,
  labelNav: c.labelNav,
  color: c.color,
  icono: c.icono,
  conteo: iniciativas.filter(i => i.categorias.includes(c.id)).length,
}))

const CONTEO_TODOS = iniciativas.length

/** Direcciones que efectivamente aparecen en el dataset. */
const DIRECCIONES_PRESENTES: { id: string; label: string }[] = (() => {
  const set = new Set(iniciativas.map(i => i.direccion))
  return Object.keys(DIRECCIONES)
    .filter(d => set.has(d))
    .map(d => ({ id: d, label: DIRECCIONES[d] }))
})()

interface EnlaceExtraVista {
  label: string
  url: string
  aria: string
}

interface TarjetaVista {
  id: string
  clave: string
  nombre: string
  tipo: string
  resumen: string
  descripcion: string
  direccion: string
  nota: string
  conEnlace: boolean
  url: string
  ariaVisitar: string
  extras: EnlaceExtraVista[]
  color: string
  retraso: string
}

function resumirDescripcion(descripcion: string, maximo = 105): string {
  if (descripcion.length <= maximo) return descripcion
  const corte = descripcion.lastIndexOf(' ', maximo)
  return `${descripcion.slice(0, corte > 0 ? corte : maximo).trimEnd()}…`
}

@Component({
  selector: 'app-ecosistema',
  templateUrl: './ecosistema.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Ecosistema {
  protected readonly chips = CHIPS
  protected readonly conteoTodos = CONTEO_TODOS
  protected readonly direcciones = DIRECCIONES_PRESENTES

  protected readonly categoria = signal<Filtro>('todos')
  protected readonly query = signal('')
  protected readonly direccion = signal('todas')
  private readonly pagina = signal(0)
  private readonly detalleActivo = signal<string | null>(null)

  protected readonly filtradas = computed(() => {
    const q = this.query().trim().toLowerCase()
    const categoria = this.categoria()
    const direccion = this.direccion()
    return iniciativas.filter(i => {
      if (categoria !== 'todos' && !i.categorias.includes(categoria)) return false
      if (direccion !== 'todas' && i.direccion !== direccion) return false
      if (q) {
        const hay =
          `${i.nombre} ${i.descripcion} ${i.tipo} ${DIRECCIONES[i.direccion]}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  })

  // Ocho fuentes por página; la cuadrícula adapta sus columnas al ancho disponible.
  protected readonly totalPaginas = computed(() =>
    Math.max(1, Math.ceil(this.filtradas().length / PAGE_SIZE))
  )
  protected readonly paginaActual = computed(() => Math.min(this.pagina(), this.totalPaginas() - 1))
  protected readonly paginas = computed(() =>
    Array.from({ length: this.totalPaginas() }, (_, i) => i)
  )

  protected readonly hayFiltros = computed(
    () => this.categoria() !== 'todos' || this.direccion() !== 'todas' || this.query().trim() !== ''
  )

  protected readonly tarjetas = computed<TarjetaVista[]>(() => {
    // React remontaba el grid con key={`${categoria}-${direccion}-${query}-${paginaActual}`}
    // para reiniciar la animación `ecoCardIn`. Aquí esa clave va en el track de
    // cada tarjeta, que es lo que fuerza a recrear los nodos.
    const clave = `${this.categoria()}-${this.direccion()}-${this.query()}-${this.paginaActual()}`
    const desde = this.paginaActual() * PAGE_SIZE
    return this.filtradas()
      .slice(desde, desde + PAGE_SIZE)
      .map((ini, idx) => {
        const principal = catById.get(ini.categorias[0])
        return {
          id: ini.id,
          clave: `${clave}-${ini.id}`,
          nombre: ini.nombre,
          tipo: ini.tipo,
          resumen: resumirDescripcion(ini.descripcion),
          descripcion: ini.descripcion,
          direccion: DIRECCIONES[ini.direccion] ?? ini.direccion,
          nota: ini.nota ?? '',
          conEnlace: ini.publico && !!ini.url,
          url: ini.url ?? '',
          ariaVisitar: `Ir a la fuente de ${ini.nombre} (se abre en una pestaña nueva)`,
          extras: (ini.enlacesExtra ?? []).map(e => ({
            label: e.label,
            url: e.url,
            aria: `${e.label} — ${ini.nombre} (se abre en una pestaña nueva)`,
          })),
          color: principal?.color ?? '#7C3AED',
          retraso: `${Math.min(idx * 45, 600)}ms`,
        }
      })
  })

  protected detalleAbierto(id: string): boolean {
    return this.detalleActivo() === id
  }

  protected alternarDetalle(id: string): void {
    this.detalleActivo.update(actual => (actual === id ? null : id))
  }

  // Cualquier cambio de filtro vuelve a la primera página. React lo hacía
  // comparando `${categoria}|${direccion}|${query}` durante el render; aquí se
  // hace en cada setter, y solo cuando el valor cambia de verdad, para que un
  // evento con el mismo valor tampoco reinicie la página (igual que allá).
  protected elegirCategoria(c: Filtro): void {
    if (this.categoria() === c) return
    this.categoria.set(c)
    this.pagina.set(0)
    this.detalleActivo.set(null)
  }

  protected buscar(valor: string): void {
    if (this.query() === valor) return
    this.query.set(valor)
    this.pagina.set(0)
    this.detalleActivo.set(null)
  }

  protected elegirDireccion(valor: string): void {
    if (this.direccion() === valor) return
    this.direccion.set(valor)
    this.pagina.set(0)
    this.detalleActivo.set(null)
  }

  protected limpiar(): void {
    const cambia =
      this.categoria() !== 'todos' || this.direccion() !== 'todas' || this.query() !== ''
    this.categoria.set('todos')
    this.direccion.set('todas')
    this.query.set('')
    if (cambia) this.pagina.set(0)
    this.detalleActivo.set(null)
  }

  protected anterior(): void {
    this.pagina.update(p => Math.max(0, p - 1))
    this.detalleActivo.set(null)
  }

  protected siguiente(): void {
    this.pagina.update(p => Math.min(this.totalPaginas() - 1, p + 1))
    this.detalleActivo.set(null)
  }

  protected irAPagina(i: number): void {
    this.pagina.set(i)
    this.detalleActivo.set(null)
  }
}
