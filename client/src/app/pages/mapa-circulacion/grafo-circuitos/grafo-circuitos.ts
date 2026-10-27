import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  HostListener,
  computed,
  effect,
  input,
  output,
  signal,
  viewChild,
  type AfterViewInit,
  type OnDestroy,
} from '@angular/core'
import type cytoscape from 'cytoscape'
import type { SimulationLinkDatum, SimulationNodeDatum } from 'd3-force'
import type { CircuitoPropuesto } from '../../../data/circuitosPropuestos'
import { CIRCUITO_CONFIG } from '../mapa-circulacion.logica'
import { GRAFO_CIRCUITOS, type SeleccionGrafo } from '../grafo-circuitos.modelo'

interface VistaPrevia {
  titulo: string
  detalle: string
  x: number
  y: number
}

const idCircuito = (id: string) => `c:${id}`
const idMunicipio = (id: number) => `m:${id}`
const posicionesGuardadas = new Map<string, { x: number; y: number }>()

interface NodoSimulado extends SimulationNodeDatum {
  id: string
  grado: number
}

interface EnlaceSimulado extends SimulationLinkDatum<NodoSimulado> {
  source: string | NodoSimulado
  target: string | NodoSimulado
  peso: number
}

const normalizar = (texto: string) =>
  texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('es-CO')

const etiquetaBreve = (circuito: CircuitoPropuesto) => {
  const nombre = circuito.nombre
    .replace(/^Circuito (?:de |del )?/i, '')
    .replace(/^Nodo (?:de )?/i, '')
  return nombre.length > 25 ? `${nombre.slice(0, 24).trimEnd()}…` : nombre
}

/** Etiquetas de componentes reales: una región o las dos presentes en un grupo mixto. */
const etiquetasZonas = (() => {
  const etiquetas = new Map<string, string>()
  const vistos = new Set<string>()
  for (const circuito of GRAFO_CIRCUITOS.circuitos) {
    if (vistos.has(circuito.id)) continue
    const pendientes = [circuito]
    const grupo: CircuitoPropuesto[] = []
    vistos.add(circuito.id)
    while (pendientes.length) {
      const actual = pendientes.pop()!
      grupo.push(actual)
      for (const conexion of GRAFO_CIRCUITOS.conexionesPorCircuito.get(actual.id) ?? []) {
        if (vistos.has(conexion.circuito.id)) continue
        vistos.add(conexion.circuito.id)
        pendientes.push(conexion.circuito)
      }
    }
    if (grupo.length < 4) continue
    const regiones = [...new Set(grupo.map(c => c.region))]
    const representante = grupo.reduce((mejor, actual) =>
      (GRAFO_CIRCUITOS.conexionesPorCircuito.get(actual.id)?.length ?? 0) >
      (GRAFO_CIRCUITOS.conexionesPorCircuito.get(mejor.id)?.length ?? 0)
        ? actual
        : mejor
    )
    etiquetas.set(representante.id, regiones.join(' · '))
  }
  return etiquetas
})()

@Component({
  selector: 'app-grafo-circuitos',
  templateUrl: './grafo-circuitos.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GrafoCircuitos implements AfterViewInit, OnDestroy {
  readonly tipo = input<string | null>(null)
  readonly region = input<string | null>(null)
  readonly seleccion = input<SeleccionGrafo | null>(null)
  readonly elegir = output<SeleccionGrafo>()
  readonly abrirMapa = output<CircuitoPropuesto>()
  readonly limpiar = output<void>()

  protected readonly busqueda = signal('')
  protected readonly vistaPrevia = signal<VistaPrevia | null>(null)
  protected readonly cargando = signal(true)
  protected readonly ampliado = signal(false)
  protected readonly configuracionTipos = CIRCUITO_CONFIG
  protected readonly tipos = Object.entries(CIRCUITO_CONFIG).map(([key, config]) => ({
    key,
    label: config.label,
    color: config.color,
  }))
  protected readonly totalCircuitos = GRAFO_CIRCUITOS.circuitos.length
  protected readonly totalMunicipios = GRAFO_CIRCUITOS.municipiosCompartidos.length
  protected readonly totalConexiones =
    [...GRAFO_CIRCUITOS.conexionesPorCircuito.values()].reduce(
      (total, vecinos) => total + vecinos.length,
      0
    ) / 2
  protected readonly totalAislados = [...GRAFO_CIRCUITOS.conexionesPorCircuito.values()].filter(
    vecinos => vecinos.length === 0
  ).length

  protected readonly filtrosActivos = computed(
    () => this.tipo() !== null || this.region() !== null || this.seleccion() !== null
  )
  protected readonly circuitoEnFoco = computed(() => {
    const seleccion = this.seleccion()
    return seleccion?.tipo === 'circuito'
      ? (GRAFO_CIRCUITOS.circuitoPorId.get(seleccion.id) ?? null)
      : null
  })
  protected readonly municipioEnFoco = computed(() => {
    const seleccion = this.seleccion()
    return seleccion?.tipo === 'municipio'
      ? (GRAFO_CIRCUITOS.municipioPorId.get(seleccion.id) ?? null)
      : null
  })
  protected readonly vecinosEnFoco = computed(() => {
    const circuito = this.circuitoEnFoco()
    return circuito ? (GRAFO_CIRCUITOS.conexionesPorCircuito.get(circuito.id) ?? []) : []
  })
  protected readonly resultados = computed(() => {
    const q = normalizar(this.busqueda().trim())
    if (q.length < 2) return []
    const circuitos = GRAFO_CIRCUITOS.circuitos
      .filter(c => normalizar(`${c.nombre} ${c.region} ${c.tipoCircuito}`).includes(q))
      .sort((a, b) => {
        const rango = (nombre: string) => {
          const n = normalizar(nombre)
          return n === q ? 0 : n.startsWith(q) ? 1 : n.includes(q) ? 2 : 3
        }
        return rango(a.nombre) - rango(b.nombre) || a.nombre.localeCompare(b.nombre, 'es')
      })
      .slice(0, 5)
      .map(c => ({ id: idCircuito(c.id), nombre: c.nombre, detalle: c.region, tipo: 'Circuito' }))
    const municipios = GRAFO_CIRCUITOS.municipios
      .filter(m => normalizar(m.nombre).includes(q))
      .slice(0, 4)
      .map(m => ({
        id: idMunicipio(m.divipola),
        nombre: m.nombre,
        detalle: `${m.circuitos.length} ${m.circuitos.length === 1 ? 'circuito' : 'circuitos'}`,
        tipo: 'Municipio',
      }))
    return [...circuitos, ...municipios].slice(0, 7)
  })

  private readonly lienzo = viewChild.required<ElementRef<HTMLDivElement>>('lienzo')
  private cy?: cytoscape.Core
  private destruido = false
  private nodoEnHover: string | null = null
  private seleccionCentrada: string | null = null
  private regionCentrada: string | null = null
  private zoomGeneral = 1

  constructor() {
    effect(() => {
      const tipo = this.tipo()
      const region = this.region()
      const seleccion = this.seleccion()
      if (this.cy && !this.cargando()) this.sincronizar(tipo, region, seleccion)
    })
  }

  async ngAfterViewInit(): Promise<void> {
    const [{ default: crearCytoscape }, fuerza] = await Promise.all([
      import('cytoscape'),
      import('d3-force'),
    ])
    if (this.destruido) return
    const restaurar = posicionesGuardadas.size >= GRAFO_CIRCUITOS.circuitos.length
    if (!restaurar) this.calcularDisposicion(fuerza)
    this.cy = crearCytoscape({
      container: this.lienzo().nativeElement,
      elements: this.crearElementos(),
      layout: { name: 'preset', fit: false },
      style: this.estilos(),
      minZoom: 0.2,
      maxZoom: 3.8,
      wheelSensitivity: 0.18,
      selectionType: 'single',
    })
    const cy = this.cy
    cy.on('mouseover', 'node.circuito, node.municipio', e => this.mostrarHover(e.target))
    cy.on('mouseout', 'node.circuito, node.municipio', () => {
      this.nodoEnHover = null
      this.vistaPrevia.set(null)
      this.resaltarSeleccion()
    })
    cy.on('mouseover', 'edge.conexion-directa', e => {
      const arista = e.target as cytoscape.EdgeSingular
      const posicion = e.renderedPosition ?? { x: 20, y: 20 }
      this.vistaPrevia.set({
        titulo: 'Cruce territorial',
        detalle: `Coinciden en ${arista.data('municipios')}`,
        x: Math.max(12, Math.min(posicion.x + 12, this.lienzo().nativeElement.clientWidth - 260)),
        y: Math.max(12, posicion.y - 20),
      })
      this.resaltarArista(arista)
    })
    cy.on('mouseout', 'edge.conexion-directa', () => {
      this.vistaPrevia.set(null)
      this.resaltarSeleccion()
    })
    cy.on('tap', 'node.circuito, node.municipio', e => this.seleccionarNodo(e.target))
    cy.on('dragfree', 'node.circuito', () => this.guardarPosiciones())
    cy.on('tap', e => {
      if (e.target === cy) {
        this.nodoEnHover = null
        this.vistaPrevia.set(null)
        this.resaltarSeleccion()
      }
    })

    this.encuadrarInicial()
    this.cargando.set(false)
    this.sincronizar(this.tipo(), this.region(), this.seleccion())
  }

  ngOnDestroy(): void {
    this.destruido = true
    this.guardarPosiciones()
    this.cy?.destroy()
    this.cy = undefined
  }

  protected buscar(evento: Event): void {
    this.busqueda.set((evento.target as HTMLInputElement).value)
  }

  protected elegirResultado(id: string): void {
    if (id.startsWith('m:')) this.asegurarMunicipio(Number(id.slice(2)))
    const nodo = this.cy?.getElementById(id)
    if (!nodo || nodo.empty()) return
    this.busqueda.set('')
    this.seleccionarNodo(nodo)
  }

  protected elegirCircuito(circuito: CircuitoPropuesto): void {
    this.elegir.emit({ tipo: 'circuito', id: circuito.id })
  }

  protected acercar(): void {
    this.cy?.zoom(Math.min((this.cy?.zoom() ?? 1) * 1.3, 3.8))
  }

  protected alejar(): void {
    this.cy?.zoom(Math.max((this.cy?.zoom() ?? 1) / 1.3, 0.2))
  }

  protected encuadrar(): void {
    this.encuadrarInicial()
  }

  protected alternarAmpliado(): void {
    this.ampliado.update(valor => !valor)
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const cy = this.cy
        if (!cy) return
        cy.resize()
        const seleccion = this.seleccion()
        const id =
          seleccion?.tipo === 'circuito'
            ? idCircuito(seleccion.id)
            : seleccion?.tipo === 'municipio'
              ? idMunicipio(seleccion.id)
              : null
        if (id) cy.center(cy.getElementById(id))
        else this.encuadrarInicial()
      })
    )
  }

  @HostListener('window:keydown.escape')
  protected cerrarConEscape(): void {
    if (this.ampliado()) this.alternarAmpliado()
  }

  private crearElementos(): cytoscape.ElementDefinition[] {
    const elementos: cytoscape.ElementDefinition[] = []
    GRAFO_CIRCUITOS.circuitos.forEach(circuito => {
      const grado = GRAFO_CIRCUITOS.conexionesPorCircuito.get(circuito.id)?.length ?? 0
      const size = Math.min(17, 6 + grado * 1.45)
      elementos.push({
        group: 'nodes',
        data: {
          id: idCircuito(circuito.id),
          label: circuito.nombre,
          labelBreve: etiquetaBreve(circuito),
          color: CIRCUITO_CONFIG[circuito.tipoCircuito]?.color ?? '#7c3aed',
          size,
          focusSize: size * 1.34,
          zona: etiquetasZonas.get(circuito.id) ?? '',
          region: circuito.region,
          tipo: circuito.tipoCircuito,
          grado,
        },
        classes: etiquetasZonas.has(circuito.id) ? 'circuito zona' : 'circuito',
        position: posicionesGuardadas.get(idCircuito(circuito.id)),
      })
    })
    const pares = new Set<string>()
    for (const circuito of GRAFO_CIRCUITOS.circuitos) {
      for (const conexion of GRAFO_CIRCUITOS.conexionesPorCircuito.get(circuito.id) ?? []) {
        const [a, b] = [circuito.id, conexion.circuito.id].sort()
        const clave = `${a}|${b}`
        if (pares.has(clave)) continue
        pares.add(clave)
        elementos.push({
          group: 'edges',
          data: {
            id: `v:${clave}`,
            source: idCircuito(a),
            target: idCircuito(b),
            municipios: conexion.municipiosTexto,
            intensidad: Math.min(2.5, 1.25 + conexion.municipios.length * 0.24),
          },
          classes: 'conexion-directa',
        })
      }
    }
    return elementos
  }

  /** En pantallas estrechas muestra una zona legible; el control de encuadre permite ver todo. */
  private encuadrarInicial(): void {
    const cy = this.cy
    if (!cy) return
    cy.stop(true)
    const circuitos = cy.nodes('.circuito')
    cy.fit(circuitos, 42)
    if (cy.width() < 500) cy.zoom(Math.max(cy.zoom(), 0.72))
    cy.center(circuitos)
    this.zoomGeneral = cy.zoom()
  }

  /** La simulación usa solo las 111 relaciones documentadas; no agrupa por región. */
  private calcularDisposicion(fuerza: typeof import('d3-force')): void {
    const nodos: NodoSimulado[] = GRAFO_CIRCUITOS.circuitos.map(c => ({
      id: c.id,
      grado: GRAFO_CIRCUITOS.conexionesPorCircuito.get(c.id)?.length ?? 0,
    }))
    const enlaces: EnlaceSimulado[] = []
    const pares = new Set<string>()
    for (const circuito of GRAFO_CIRCUITOS.circuitos) {
      for (const conexion of GRAFO_CIRCUITOS.conexionesPorCircuito.get(circuito.id) ?? []) {
        const [a, b] = [circuito.id, conexion.circuito.id].sort()
        const clave = `${a}|${b}`
        if (pares.has(clave)) continue
        pares.add(clave)
        enlaces.push({
          source: a,
          target: b,
          peso: conexion.municipios.length,
        })
      }
    }

    const simulacion = fuerza
      .forceSimulation<NodoSimulado>(nodos)
      .force(
        'enlaces',
        fuerza
          .forceLink<NodoSimulado, EnlaceSimulado>(enlaces)
          .id(n => n.id)
          .distance(enlace => Math.max(78, 126 - enlace.peso * 5))
          .strength(enlace => Math.min(0.55, 0.23 + enlace.peso * 0.06))
      )
      .force(
        'repulsion',
        fuerza.forceManyBody<NodoSimulado>().strength(n => -240 - n.grado * 14)
      )
      .force(
        'colision',
        fuerza.forceCollide<NodoSimulado>().radius(n => 25 + n.grado * 1.1)
      )
      .force('horizontal', fuerza.forceX<NodoSimulado>(0).strength(0.014))
      .force('vertical', fuerza.forceY<NodoSimulado>(0).strength(0.026))
      .velocityDecay(0.36)
      .stop()
    simulacion.tick(500)

    const xs = nodos.map(n => n.x ?? 0)
    const ys = nodos.map(n => n.y ?? 0)
    const minX = Math.min(...xs)
    const minY = Math.min(...ys)
    const ancho = Math.max(1, Math.max(...xs) - minX)
    const alto = Math.max(1, Math.max(...ys) - minY)
    for (const nodo of nodos) {
      posicionesGuardadas.set(idCircuito(nodo.id), {
        x: (((nodo.x ?? 0) - minX) / ancho - 0.5) * 1530,
        y: (((nodo.y ?? 0) - minY) / alto - 0.5) * 780,
      })
    }
  }

  private estilos(): cytoscape.StylesheetJson {
    return [
      {
        selector: 'node.circuito',
        style: {
          shape: 'ellipse',
          width: 'data(size)',
          height: 'data(size)',
          'background-color': '#a8a4b4',
          'border-width': 1.1,
          'border-color': 'data(color)',
          label: 'data(label)',
          'font-family': 'inherit',
          'font-size': 12,
          'font-weight': 700,
          color: '#f8f6ff',
          'text-wrap': 'wrap',
          'text-max-width': '190px',
          'text-valign': 'bottom',
          'text-margin-y': 8,
          'text-background-color': '#201b30',
          'text-background-opacity': 0.92,
          'text-background-padding': '4px',
          'text-background-shape': 'roundrectangle',
          'text-opacity': 0,
        },
      },
      {
        selector: 'node.zona',
        style: {
          label: 'data(zona)',
          'font-size': 16,
          'font-weight': 600,
          color: '#d0c4dd',
          'text-valign': 'top',
          'text-margin-y': -16,
          'text-max-width': '145px',
          'text-background-color': '#1b1824',
          'text-background-opacity': 0.82,
          'text-background-padding': '2px',
          'text-opacity': 0.88,
          'min-zoomed-font-size': 7,
        },
      },
      {
        selector: 'node.municipio',
        style: {
          shape: 'diamond',
          width: 'data(size)',
          height: 'data(size)',
          'background-color': '#f7f3ff',
          'border-width': 2,
          'border-color': '#8b5cf6',
          label: 'data(label)',
          'font-size': 12,
          'font-weight': 700,
          color: '#fff',
          'text-valign': 'bottom',
          'text-margin-y': 8,
          'text-background-color': '#201b30',
          'text-background-opacity': 0.92,
          'text-background-padding': '4px',
          'text-opacity': 0,
        },
      },
      {
        selector: 'node.vecino-etiquetado',
        style: {
          label: 'data(labelBreve)',
          'font-size': 10,
          'font-weight': 600,
          color: '#e0d5ec',
          'text-wrap': 'ellipsis',
          'text-max-width': '108px',
          'text-background-color': '#1b1824',
          'text-background-opacity': 0.85,
          'text-background-padding': '2px',
          'text-opacity': 0.94,
          'min-zoomed-font-size': 8,
        },
      },
      {
        selector: 'node.vecino-etiquetado.etiqueta-izq',
        style: { 'text-halign': 'left', 'text-margin-x': -20 },
      },
      {
        selector: 'node.vecino-etiquetado.etiqueta-der',
        style: { 'text-halign': 'right', 'text-margin-x': 20 },
      },
      {
        selector: 'node.vecino-etiquetado.etiqueta-arriba',
        style: { 'text-valign': 'top', 'text-margin-y': -16 },
      },
      {
        selector: 'node.vecino-etiquetado.etiqueta-abajo',
        style: { 'text-valign': 'bottom', 'text-margin-y': 16 },
      },
      {
        selector: 'node.vecino-etiquetado.etiqueta-rango-1.etiqueta-izq',
        style: { 'text-margin-x': -32 },
      },
      {
        selector: 'node.vecino-etiquetado.etiqueta-rango-1.etiqueta-der',
        style: { 'text-margin-x': 32 },
      },
      {
        selector: 'node.vecino-etiquetado.etiqueta-rango-1.etiqueta-arriba',
        style: { 'text-margin-y': -30 },
      },
      {
        selector: 'node.vecino-etiquetado.etiqueta-rango-1.etiqueta-abajo',
        style: { 'text-margin-y': 30 },
      },
      {
        selector: 'node.vecino-etiquetado.etiqueta-rango-2.etiqueta-izq',
        style: { 'text-margin-x': -44 },
      },
      {
        selector: 'node.vecino-etiquetado.etiqueta-rango-2.etiqueta-der',
        style: { 'text-margin-x': 44 },
      },
      {
        selector: 'node.vecino-etiquetado.etiqueta-rango-2.etiqueta-arriba',
        style: { 'text-margin-y': -44 },
      },
      {
        selector: 'node.vecino-etiquetado.etiqueta-rango-2.etiqueta-abajo',
        style: { 'text-margin-y': 44 },
      },
      {
        selector: 'edge.conexion-directa',
        style: {
          width: 'data(intensidad)',
          'line-color': '#bdb8c7',
          opacity: 0.52,
          'curve-style': 'straight',
        },
      },
      {
        selector: 'edge.participacion',
        style: {
          width: 1.8,
          'line-color': '#a99ae0',
          opacity: 0.78,
          'curve-style': 'straight',
        },
      },
      { selector: '.atenuado', style: { opacity: 0.12 } },
      {
        selector: 'node.conectado',
        style: { opacity: 1, 'background-color': 'data(color)' },
      },
      {
        selector: 'edge.conectado',
        style: { 'line-color': 'data(focusColor)', width: 3.4, opacity: 1 },
      },
      {
        selector: 'node.seleccionado',
        style: {
          width: 'data(focusSize)',
          height: 'data(focusSize)',
          label: 'data(labelBreve)',
          'background-color': 'data(color)',
          'border-width': 2.4,
          'border-color': '#fff',
          'font-size': 12,
          'text-valign': 'bottom',
          'text-margin-y': 8,
          'text-max-width': '190px',
          'text-opacity': 1,
          'z-index': 100,
          opacity: 1,
        },
      },
      { selector: 'node.tipo-atenuado, node.region-atenuada', style: { opacity: 0.24 } },
      {
        selector: 'node.conectado.tipo-atenuado, node.conectado.region-atenuada, node.seleccionado',
        style: { opacity: 1 },
      },
    ]
  }

  private mostrarHover(nodo: cytoscape.NodeSingular): void {
    this.nodoEnHover = nodo.id()
    const circuito = nodo.hasClass('circuito')
      ? GRAFO_CIRCUITOS.circuitoPorId.get(nodo.id().slice(2))
      : null
    const municipio = nodo.hasClass('municipio')
      ? GRAFO_CIRCUITOS.municipioPorId.get(Number(nodo.id().slice(2)))
      : null
    const posicion = nodo.renderedPosition()
    this.vistaPrevia.set({
      titulo: circuito?.nombre ?? municipio?.nombre ?? '',
      detalle: circuito
        ? `${CIRCUITO_CONFIG[circuito.tipoCircuito]?.label ?? ''} · ${circuito.region} · ${GRAFO_CIRCUITOS.conexionesPorCircuito.get(circuito.id)?.length ?? 0} conexiones`
        : `${municipio?.circuitos.length ?? 0} circuitos pasan por este municipio`,
      x: Math.max(12, Math.min(posicion.x + 14, this.lienzo().nativeElement.clientWidth - 260)),
      y: Math.max(12, posicion.y - 20),
    })
    this.resaltarNodo(nodo.id())
  }

  private seleccionarNodo(nodo: cytoscape.NodeSingular): void {
    this.elegir.emit(
      nodo.hasClass('circuito')
        ? { tipo: 'circuito', id: nodo.id().slice(2) }
        : { tipo: 'municipio', id: Number(nodo.id().slice(2)) }
    )
  }

  private sincronizar(
    tipo: string | null,
    region: string | null,
    seleccion: SeleccionGrafo | null
  ): void {
    const cy = this.cy
    if (!cy) return
    const idSeleccion =
      seleccion?.tipo === 'circuito'
        ? idCircuito(seleccion.id)
        : seleccion?.tipo === 'municipio'
          ? idMunicipio(seleccion.id)
          : null
    if (idSeleccion !== this.seleccionCentrada) {
      this.nodoEnHover = null
      this.vistaPrevia.set(null)
    }
    cy.nodes('.circuito').removeClass('tipo-atenuado region-atenuada')
    if (tipo)
      cy.nodes('.circuito')
        .filter(n => n.data('tipo') !== tipo)
        .addClass('tipo-atenuado')
    if (region)
      cy.nodes('.circuito')
        .filter(n => n.data('region') !== region)
        .addClass('region-atenuada')
    cy.elements('.parada-propia').remove()
    if (seleccion?.tipo === 'municipio') this.asegurarMunicipio(seleccion.id)
    this.resaltarSeleccion()
    if (idSeleccion && idSeleccion !== this.seleccionCentrada) {
      const nodo = cy.getElementById(idSeleccion)
      if (!nodo.empty()) {
        const nivel = Math.max(cy.zoom(), this.zoomGeneral * 1.85, cy.width() < 500 ? 1.2 : 1.35)
        cy.stop(true)
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
          cy.zoom(nivel)
          cy.center(nodo)
        } else {
          cy.animate({ zoom: nivel, center: { eles: nodo } }, { duration: 220, easing: 'ease-out' })
        }
      }
    } else if (
      !idSeleccion &&
      region &&
      (region !== this.regionCentrada || this.seleccionCentrada)
    ) {
      const nodos = cy.nodes('.circuito').filter(n => n.data('region') === region)
      if (nodos.length) {
        cy.stop(true)
        cy.fit(nodos, 85)
        if (cy.zoom() > 1.45) {
          cy.zoom(1.45)
          cy.center(nodos)
        }
      }
    } else if (!idSeleccion && !region && (this.seleccionCentrada || this.regionCentrada)) {
      this.encuadrarInicial()
    }
    this.seleccionCentrada = idSeleccion
    this.regionCentrada = region
  }

  private asegurarMunicipio(divipola: number): void {
    const cy = this.cy
    const municipio = GRAFO_CIRCUITOS.municipioPorId.get(divipola)
    if (!cy || !municipio || !cy.getElementById(idMunicipio(divipola)).empty()) return
    const posiciones = municipio.circuitos.map(c => cy.getElementById(idCircuito(c.id)).position())
    const centro = {
      x: posiciones.reduce((n, p) => n + p.x, 0) / posiciones.length,
      y: posiciones.reduce((n, p) => n + p.y, 0) / posiciones.length,
    }
    cy.add({
      group: 'nodes',
      data: {
        id: idMunicipio(divipola),
        label: municipio.nombre,
        labelBreve: municipio.nombre,
        color: '#8b5cf6',
        size: 12,
        focusSize: 17,
      },
      classes: 'municipio parada-propia',
      position: { x: centro.x + 22, y: centro.y - 22 },
    })
    for (const circuito of municipio.circuitos) {
      cy.add({
        group: 'edges',
        data: {
          id: `e:${divipola}:${circuito.id}`,
          source: idMunicipio(divipola),
          target: idCircuito(circuito.id),
          focusColor: CIRCUITO_CONFIG[circuito.tipoCircuito]?.color ?? '#8b5cf6',
        },
        classes: 'participacion parada-propia',
      })
    }
  }

  private resaltarSeleccion(): void {
    const seleccion = this.seleccion()
    const id =
      this.nodoEnHover ??
      (seleccion?.tipo === 'circuito'
        ? idCircuito(seleccion.id)
        : seleccion?.tipo === 'municipio'
          ? idMunicipio(seleccion.id)
          : null)
    this.resaltarNodo(id)
  }

  private resaltarNodo(id: string | null): void {
    const cy = this.cy
    if (!cy) return
    cy.elements().removeClass(
      'atenuado conectado seleccionado vecino-etiquetado etiqueta-izq etiqueta-der etiqueta-arriba etiqueta-abajo etiqueta-rango-1 etiqueta-rango-2'
    )
    if (!id) return
    const nodo = cy.getElementById(id)
    if (nodo.empty()) return
    cy.elements().addClass('atenuado')
    const aristas = nodo.connectedEdges()
    const vecinos = aristas.connectedNodes().union(nodo)
    aristas.union(vecinos).removeClass('atenuado').addClass('conectado')
    const color = nodo.hasClass('circuito') ? nodo.data('color') : '#8b5cf6'
    aristas.data('focusColor', color)
    const seleccion = this.seleccion()
    const idSeleccion =
      seleccion?.tipo === 'circuito'
        ? idCircuito(seleccion.id)
        : seleccion?.tipo === 'municipio'
          ? idMunicipio(seleccion.id)
          : null
    if (id === idSeleccion) {
      const porCuadrante = new Map<string, cytoscape.NodeSingular[]>()
      vecinos.not(nodo).forEach(vecino => {
        const dx = vecino.position().x - nodo.position().x
        const dy = vecino.position().y - nodo.position().y
        const cuadrante = `${dx < 0 ? 'izq' : 'der'}-${dy < 0 ? 'arriba' : 'abajo'}`
        const grupo = porCuadrante.get(cuadrante) ?? []
        grupo.push(vecino)
        porCuadrante.set(cuadrante, grupo)
      })
      porCuadrante.forEach((grupo, cuadrante) => {
        const arriba = cuadrante.endsWith('arriba')
        grupo.sort((a, b) =>
          arriba ? b.position().y - a.position().y : a.position().y - b.position().y
        )
        grupo.forEach((vecino, indice) => {
          const rango = Math.min(2, indice)
          vecino.addClass(
            `vecino-etiquetado ${cuadrante.startsWith('izq') ? 'etiqueta-izq' : 'etiqueta-der'} ${arriba ? 'etiqueta-arriba' : 'etiqueta-abajo'}${rango ? ` etiqueta-rango-${rango}` : ''}`
          )
        })
      })
    }
    nodo.addClass('seleccionado')
  }

  private resaltarArista(arista: cytoscape.EdgeSingular): void {
    const cy = this.cy
    if (!cy) return
    cy.elements()
      .removeClass(
        'atenuado conectado seleccionado vecino-etiquetado etiqueta-izq etiqueta-der etiqueta-arriba etiqueta-abajo etiqueta-rango-1 etiqueta-rango-2'
      )
      .addClass('atenuado')
    const extremos = arista.connectedNodes()
    arista.union(extremos).removeClass('atenuado').addClass('conectado')
    arista.data('focusColor', '#a98bea')
  }

  private guardarPosiciones(): void {
    this.cy?.nodes('.circuito').forEach(n => {
      posicionesGuardadas.set(n.id(), n.position())
    })
  }
}
