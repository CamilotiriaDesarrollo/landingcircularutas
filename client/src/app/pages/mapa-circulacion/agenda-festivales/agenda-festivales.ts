import {
  ChangeDetectionStrategy, Component, ElementRef, computed, effect, signal, viewChild,
  type AfterViewInit, type OnDestroy, type OnInit,
} from '@angular/core'
import * as L from 'leaflet'
import type { Feature, FeatureCollection, MultiPolygon, Polygon } from 'geojson'
import { COLOMBIA_BOUNDS } from '../mapa-circulacion.logica'

interface Festival {
  id: string
  nombre: string
  descripcion: string | null
  categoria: string
  subcategoria: string | null
  departamento: string
  municipio: string
  departamentoCodigo: string | null
  municipioCodigo: string | null
  region: string
  fechaInicio: string | null
  fechaFin: string | null
  mesReferencia: number | null
  precision: string
  estadoVerificacion: string | null
  periodicidad: string | null
  sede: string | null
  organizador: string | null
  acceso: string | null
  sitio: string | null
  fuente: string | null
  urlFuente: string | null
  notas: string | null
  alertaAcceso: string | null
}
interface AreaProps {
  codigo: string
  nombre: string
  departamentoCodigo?: string
  departamento?: string
}
type AreaFeature = Feature<Polygon | MultiPolygon, AreaProps>
type Areas = FeatureCollection<Polygon | MultiPolygon, AreaProps>
interface AreaResultado { codigo: string; nombre: string; total: number }
type EstadoAgenda = 'todos' | 'pendientes' | 'pasados'

const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre']
const COLORES: Record<string, string> = {
  'Tradición y folclor': '#c65b16',
  'Festival cultural y comunitario': '#7443e7',
  'Música': '#e02c79',
  'Literatura y libro': '#099fe5',
  'Cine y audiovisual': '#6554d7',
  'Feria y exposición': '#d18d00',
  'Gastronomía': '#cf6b26',
  'Religioso y patronal': '#746596',
  'Festividades y saberes indígenas': '#008d80',
  'Danza': '#b2389a',
  'Teatro y artes escénicas': '#7b45e2',
  'Artes visuales y artesanías': '#00918b',
}

function fechaLegible(iso: string): string {
  const [anio, mes, dia] = iso.split('-').map(Number)
  return `${dia} de ${MESES[mes - 1].toLowerCase()} de ${anio}`
}
function fechaLocal(): string {
  const hoy = new Date()
  return `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}-${String(hoy.getDate()).padStart(2, '0')}`
}
function coincideEstado(e: Festival, estado: EstadoAgenda, hoy: string): boolean {
  if (estado === 'todos') return true
  if (e.fechaInicio) {
    const pasado = (e.fechaFin ?? e.fechaInicio) < hoy
    return estado === (pasado ? 'pasados' : 'pendientes')
  }
  if (!e.mesReferencia) return false
  const mesActual = Number(hoy.slice(5, 7))
  const anioActual = Number(hoy.slice(0, 4))
  const pasado = anioActual > 2026 || (anioActual === 2026 && e.mesReferencia < mesActual)
  return estado === (pasado ? 'pasados' : 'pendientes')
}
function coincideMes(e: Festival, mes: number): boolean {
  if (!mes) return true
  if (e.fechaInicio) {
    const inicio = `2026-${String(mes).padStart(2, '0')}-01`
    const fin = `2026-${String(mes).padStart(2, '0')}-${new Date(2026, mes, 0).getDate()}`
    return e.fechaInicio <= fin && (e.fechaFin ?? e.fechaInicio) >= inicio
  }
  return e.mesReferencia === mes
}
function ordenarEventos(a: Festival, b: Festival): number {
  const ma = a.fechaInicio ? Number(a.fechaInicio.slice(5, 7)) : (a.mesReferencia ?? 13)
  const mb = b.fechaInicio ? Number(b.fechaInicio.slice(5, 7)) : (b.mesReferencia ?? 13)
  return ma - mb || (a.fechaInicio ?? '').localeCompare(b.fechaInicio ?? '') || a.nombre.localeCompare(b.nombre, 'es')
}
function escapar(value: string): string {
  return value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c)
}

@Component({
  selector: 'app-agenda-festivales',
  templateUrl: './agenda-festivales.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AgendaFestivales implements OnInit, AfterViewInit, OnDestroy {
  protected readonly eventos = signal<Festival[]>([])
  protected readonly departamentosGeo = signal<Areas | null>(null)
  protected readonly municipiosGeo = signal<Areas | null>(null)
  protected readonly cargando = signal(true)
  protected readonly error = signal(false)
  protected readonly categoria = signal('Todas')
  protected readonly departamentoCodigo = signal('Todos')
  protected readonly municipioCodigo = signal('Todos')
  protected readonly mes = signal(0)
  protected readonly estadoAgenda = signal<EstadoAgenda>('pendientes')
  protected readonly eventoAbierto = signal<string | null>(null)
  protected readonly limiteResultados = signal(40)
  protected readonly MESES = MESES
  protected readonly color = (categoria: string) => COLORES[categoria] ?? '#7443e7'
  private readonly mapaEl = viewChild<ElementRef<HTMLDivElement>>('mapaAgenda')
  private mapa?: L.Map
  private capaAreas?: L.GeoJSON
  private renderAnterior = ''

  protected readonly categorias = computed(() => [...new Set(this.eventos().map(e => e.categoria))].sort((a, b) => a.localeCompare(b, 'es')))
  protected readonly baseFiltrados = computed(() => {
    const hoy = fechaLocal()
    return this.eventos().filter(e =>
      (this.categoria() === 'Todas' || e.categoria === this.categoria()) &&
      coincideMes(e, this.mes()) && coincideEstado(e, this.estadoAgenda(), hoy)
    )
  })
  protected readonly resultados = computed(() => {
    const lista = this.baseFiltrados().filter(e =>
      (this.departamentoCodigo() === 'Todos' || (this.departamentoCodigo() === 'Nacional' ? !e.departamentoCodigo : e.departamentoCodigo === this.departamentoCodigo())) &&
      (this.municipioCodigo() === 'Todos' || (this.municipioCodigo() === 'sin-municipio' ? !e.municipioCodigo : e.municipioCodigo === this.municipioCodigo()))
    ).sort(ordenarEventos)
    return this.estadoAgenda() === 'pasados' ? lista.reverse() : lista
  })
  protected readonly resultadosVisibles = computed(() => this.resultados().slice(0, this.limiteResultados()))
  protected readonly conteoDepartamentos = computed(() => {
    const counts = new Map<string, number>()
    for (const e of this.baseFiltrados()) {
      const code = e.departamentoCodigo ?? 'Nacional'
      counts.set(code, (counts.get(code) ?? 0) + 1)
    }
    return counts
  })
  protected readonly conteoMunicipios = computed(() => {
    const counts = new Map<string, number>()
    for (const e of this.baseFiltrados()) {
      if (e.departamentoCodigo !== this.departamentoCodigo()) continue
      const code = e.municipioCodigo ?? 'sin-municipio'
      counts.set(code, (counts.get(code) ?? 0) + 1)
    }
    return counts
  })
  protected readonly nombreDepartamento = (code: string): string => {
    if (code === 'Nacional') return 'Nacional y varios territorios'
    return this.eventos().find(e => e.departamentoCodigo === code)?.departamento
      ?? this.departamentosGeo()?.features.find(f => f.properties.codigo === code)?.properties.nombre
      ?? code
  }
  protected readonly nombreMunicipio = (code: string): string => {
    if (code === 'sin-municipio') return 'Sin municipio único'
    return this.eventos().find(e => e.municipioCodigo === code)?.municipio
      ?? this.municipiosGeo()?.features.find(f => f.properties.codigo === code)?.properties.nombre
      ?? code
  }
  protected readonly departamentos = computed<AreaResultado[]>(() => {
    const counts = this.conteoDepartamentos()
    const areas = (this.departamentosGeo()?.features ?? [])
      .map(f => ({ codigo: f.properties.codigo, nombre: this.nombreDepartamento(f.properties.codigo), total: counts.get(f.properties.codigo) ?? 0 }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))
    if (counts.get('Nacional')) areas.push({ codigo: 'Nacional', nombre: this.nombreDepartamento('Nacional'), total: counts.get('Nacional')! })
    return areas
  })
  protected readonly municipiosOpciones = computed<AreaResultado[]>(() => {
    const dept = this.departamentoCodigo()
    if (dept === 'Todos' || dept === 'Nacional') return []
    const counts = this.conteoMunicipios()
    const options = (this.municipiosGeo()?.features ?? [])
      .filter(f => f.properties.departamentoCodigo === dept)
      .map(f => ({ codigo: f.properties.codigo, nombre: this.nombreMunicipio(f.properties.codigo), total: counts.get(f.properties.codigo) ?? 0 }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))
    if (counts.get('sin-municipio')) options.push({ codigo: 'sin-municipio', nombre: 'Sin municipio único', total: counts.get('sin-municipio')! })
    return options
  })
  protected readonly departamentosConEventos = computed(() => this.departamentos().filter(d => d.total > 0).sort((a, b) => b.total - a.total || a.nombre.localeCompare(b.nombre, 'es')))
  protected readonly municipiosConEventos = computed(() => this.municipiosOpciones().filter(m => m.total > 0).sort((a, b) => b.total - a.total || a.nombre.localeCompare(b.nombre, 'es')))
  protected readonly vistaTerritorial = computed<'pais' | 'departamento' | 'municipio'>(() =>
    this.departamentoCodigo() === 'Todos' ? 'pais' : this.municipioCodigo() === 'Todos' ? 'departamento' : 'municipio'
  )
  protected readonly colorActivo = computed(() => this.categoria() === 'Todas' ? '#7443e7' : this.color(this.categoria()))
  protected readonly estadoTexto = computed(() => this.estadoAgenda() === 'pasados' ? 'Ya pasaron' : this.estadoAgenda() === 'pendientes' ? 'Pendientes del año' : 'Todo 2026')
  protected readonly tituloResultados = computed(() => {
    if (this.departamentoCodigo() === 'Todos') return this.estadoAgenda() === 'pasados' ? 'Festivales que ya pasaron' : this.estadoAgenda() === 'pendientes' ? 'Festivales por suceder' : 'Todos los festivales'
    if (this.departamentoCodigo() === 'Nacional') return 'Festivales de alcance nacional'
    if (this.municipioCodigo() === 'Todos') return `Festivales en ${this.nombreDepartamento(this.departamentoCodigo())}`
    if (this.municipioCodigo() === 'sin-municipio') return 'Festivales sin municipio único'
    return `Festivales en ${this.nombreMunicipio(this.municipioCodigo())}`
  })
  protected readonly conteoAreasVisibles = computed(() => this.departamentoCodigo() === 'Todos'
    ? this.departamentosConEventos().filter(d => d.codigo !== 'Nacional').length
    : this.municipiosConEventos().filter(m => m.codigo !== 'sin-municipio').length
  )

  constructor() {
    effect(() => {
      this.departamentosGeo(); this.municipiosGeo(); this.baseFiltrados()
      this.departamentoCodigo(); this.municipioCodigo()
      this.pintarMapa()
    })
  }

  async ngOnInit(): Promise<void> {
    try {
      const [eventos, departamentos, municipios] = await Promise.all([
        this.cargar<{ eventos: Festival[] }>('/data/festivales2026.json'),
        this.cargar<Areas>('/data/agenda_departamentos.geojson'),
        this.cargar<Areas>('/data/agenda_municipios.geojson'),
      ])
      this.eventos.set(eventos.eventos)
      this.departamentosGeo.set(departamentos)
      this.municipiosGeo.set(municipios)
    } catch {
      this.error.set(true)
    } finally {
      this.cargando.set(false)
    }
  }

  private async cargar<T>(path: string): Promise<T> {
    const response = await fetch(path)
    if (!response.ok) throw new Error(`HTTP ${response.status}: ${path}`)
    return response.json() as Promise<T>
  }

  ngAfterViewInit(): void {
    const el = this.mapaEl()?.nativeElement
    if (!el) return
    const map = L.map(el, { scrollWheelZoom: false, zoomControl: true, preferCanvas: false })
    map.fitBounds(COLOMBIA_BOUNDS, { padding: [16, 16] })
    L.tileLayer('https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}', { attribution: 'Tiles &copy; Esri', maxNativeZoom: 16 }).addTo(map)
    map.createPane('agenda-labels')
    map.getPane('agenda-labels')!.style.zIndex = '650'
    map.getPane('agenda-labels')!.style.pointerEvents = 'none'
    L.tileLayer('https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}', { pane: 'agenda-labels', maxNativeZoom: 16 }).addTo(map)
    this.mapa = map
    requestAnimationFrame(() => { map.invalidateSize(); this.pintarMapa() })
  }

  ngOnDestroy(): void { this.mapa?.remove(); this.mapa = undefined }

  private pintarMapa(): void {
    const map = this.mapa
    const departamento = this.departamentoCodigo()
    const municipio = this.municipioCodigo()
    const departamentos = this.departamentosGeo()
    const municipios = this.municipiosGeo()
    if (!map || !departamentos || !municipios) return
    const stamp = `${this.categoria()}|${this.mes()}|${this.estadoAgenda()}|${departamento}|${municipio}|${this.eventos().length}`
    if (stamp === this.renderAnterior) return
    this.renderAnterior = stamp
    if (this.capaAreas) map.removeLayer(this.capaAreas)
    const porDepartamento = departamento === 'Todos'
    const features = porDepartamento ? departamentos.features : municipios.features.filter(f => f.properties.departamentoCodigo === departamento)
    const counts = porDepartamento ? this.conteoDepartamentos() : this.conteoMunicipios()
    const max = Math.max(1, ...counts.values())
    const accent = this.colorActivo()
    const geo: Areas = { type: 'FeatureCollection', features }
    this.capaAreas = L.geoJSON(geo, {
      style: feature => {
        const code = (feature?.properties as AreaProps | undefined)?.codigo ?? ''
        const count = counts.get(code) ?? 0
        const active = !porDepartamento && municipio === code
        return {
          color: active ? '#301064' : count ? accent : '#cfc7dc',
          weight: active ? 3 : count ? 1.25 : .65,
          fillColor: active || count ? accent : '#e8e4ed',
          fillOpacity: active ? .48 : count ? .11 + .31 * Math.sqrt(count / max) : .055,
          opacity: active ? 1 : count ? .75 : .45,
        }
      },
      onEachFeature: (feature, layer) => {
        const props = feature.properties as AreaProps
        const code = props.codigo
        const count = counts.get(code) ?? 0
        const name = porDepartamento ? this.nombreDepartamento(code) : this.nombreMunicipio(code)
        layer.bindTooltip(`<strong>${escapar(name)}</strong><br>${count} ${count === 1 ? 'festival' : 'festivales'}`, { sticky: true })
        layer.on('click', () => porDepartamento ? this.elegirDepartamento(code) : this.elegirMunicipio(code))
        layer.on('mouseover', () => (layer as L.Path).setStyle({ weight: 2.6, fillOpacity: count ? .5 : .16 }))
        layer.on('mouseout', () => this.capaAreas?.resetStyle(layer))
        layer.on('add', () => {
          const element = (layer as L.Path).getElement() as SVGElement | undefined
          if (!element) return
          element.dataset['areaCode'] = code
          element.setAttribute('role', 'button')
          element.setAttribute('tabindex', '0')
          element.setAttribute('aria-label', `${name}: ${count} ${count === 1 ? 'festival' : 'festivales'}`)
          element.addEventListener('keydown', event => {
            if (event.key !== 'Enter' && event.key !== ' ') return
            event.preventDefault()
            porDepartamento ? this.elegirDepartamento(code) : this.elegirMunicipio(code)
          })
        })
      },
    }).addTo(map)
  }

  protected elegirDepartamento(code: string): void {
    if (code === 'Todos') { this.volverPais(); return }
    this.departamentoCodigo.set(code)
    this.municipioCodigo.set('Todos')
    this.eventoAbierto.set(null)
    this.limiteResultados.set(40)
    this.encuadrarDepartamento(code)
  }
  protected elegirMunicipio(code: string): void {
    if (code === 'Todos') { this.volverDepartamento(); return }
    this.municipioCodigo.set(code)
    this.eventoAbierto.set(null)
    this.limiteResultados.set(40)
    this.encuadrarMunicipio(code)
  }
  protected volverPais(): void {
    this.departamentoCodigo.set('Todos')
    this.municipioCodigo.set('Todos')
    this.eventoAbierto.set(null)
    this.limiteResultados.set(40)
    this.mapa?.fitBounds(COLOMBIA_BOUNDS, { padding: [16, 16] })
  }
  protected volverDepartamento(): void {
    this.municipioCodigo.set('Todos')
    this.eventoAbierto.set(null)
    this.limiteResultados.set(40)
    this.encuadrarDepartamento(this.departamentoCodigo())
  }
  protected limpiar(): void {
    this.categoria.set('Todas')
    this.mes.set(0)
    this.estadoAgenda.set('pendientes')
    this.volverPais()
  }
  protected cambiarCategoria(value: string): void { this.categoria.set(value); this.eventoAbierto.set(null); this.limiteResultados.set(40) }
  protected cambiarMes(value: number): void { this.mes.set(value); this.eventoAbierto.set(null); this.limiteResultados.set(40) }
  protected cambiarEstadoAgenda(value: EstadoAgenda): void { this.estadoAgenda.set(value); this.eventoAbierto.set(null); this.limiteResultados.set(40) }
  protected mostrarMas(): void { this.limiteResultados.update(n => n + 40) }
  protected alternarEvento(id: string): void { this.eventoAbierto.update(actual => actual === id ? null : id) }

  private encuadrarDepartamento(code: string): void {
    if (code === 'Nacional') { this.mapa?.fitBounds(COLOMBIA_BOUNDS, { padding: [16, 16] }); return }
    const feature = this.departamentosGeo()?.features.find(f => f.properties.codigo === code)
    this.encuadrar(feature, 8)
  }
  private encuadrarMunicipio(code: string): void {
    if (code === 'sin-municipio') return
    const feature = this.municipiosGeo()?.features.find(f => f.properties.codigo === code)
    this.encuadrar(feature, 11)
  }
  private encuadrar(feature: AreaFeature | undefined, maxZoom: number): void {
    if (!feature || !this.mapa) return
    this.mapa.flyToBounds(L.geoJSON(feature).getBounds(), { padding: [35, 35], maxZoom, duration: .5 })
  }

  protected textoFecha(e: Festival): string {
    if (e.precision === 'Día ritual calculado' && e.fechaInicio) return `${fechaLegible(e.fechaInicio)} · cálculo ritual, verificar con la comunidad`
    if (e.fechaInicio) return e.fechaFin && e.fechaFin !== e.fechaInicio ? `${fechaLegible(e.fechaInicio)} – ${fechaLegible(e.fechaFin)}` : fechaLegible(e.fechaInicio)
    if (e.mesReferencia) return `${MESES[e.mesReferencia - 1]} de 2026 · mes de referencia, día por confirmar`
    return 'Fecha de 2026 por precisar'
  }
  protected diaCard(e: Festival): string {
    return e.fechaInicio ? String(Number(e.fechaInicio.slice(8, 10))) : '—'
  }
  protected mesCard(e: Festival): string {
    const mes = e.fechaInicio ? Number(e.fechaInicio.slice(5, 7)) : e.mesReferencia
    return mes ? MESES[mes - 1].slice(0, 3).toLocaleUpperCase('es-CO') : '2026'
  }
  protected tipoFecha(e: Festival): string { return e.precision === 'Día ritual calculado' ? 'Día ritual calculado' : e.fechaInicio ? 'Fecha publicada' : e.mesReferencia ? 'Mes estimado' : 'Sin fecha precisa' }
  protected esFechaPublicada(e: Festival): boolean { return e.precision === 'Día/intervalo publicado' }
  protected enlaceSeguro(url: string | null): string | null {
    if (!url) return null
    try { const parsed = new URL(url); return ['http:', 'https:'].includes(parsed.protocol) ? parsed.href : null } catch { return null }
  }
}
