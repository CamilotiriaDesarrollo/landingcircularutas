import { ChangeDetectionStrategy, Component, inject, output, signal } from '@angular/core'
// Las dos vistas del módulo de circulación van en bloques @defer separados:
// el escritorio trae Leaflet (y, al abrir la constelación, cytoscape y
// d3-force); el teléfono nunca los pide.
import { MapaCirculacion } from '@/pages/mapa-circulacion/mapa-circulacion'
import { CirculacionMovil } from '@/pages/circulacion-movil/circulacion-movil'
import { Ecosistema } from '@/components/ecosistema/ecosistema'
import { Pantalla } from '@/services/pantalla'
import { EstilosLeaflet } from '@/services/estilos-leaflet'

interface MarcoItem {
  year: string
  titulo: string
  subtitulo: string
  descripcion: string
}

interface SncCard {
  inicial: string
  titulo: string
  descripcion?: string
  lineas?: string[]
}

const MARCO_ITEMS: MarcoItem[] = [
  {
    year: '1997',
    titulo: 'Ley 397 de 1997',
    subtitulo: 'Ley General de Cultura',
    descripcion:
      'Establece los principios fundamentales de la cultura como derecho y bien público en Colombia. Define el Sistema Nacional de Cultura y los mecanismos para proteger, fomentar y difundir las expresiones culturales del país, reconociendo la circulación como eje del desarrollo cultural.',
  },
  {
    year: '2003',
    titulo: 'CONPES 3162 de 2003',
    subtitulo: 'Plan Nacional de Cultura 2001–2010',
    descripcion:
      'Define los lineamientos para la sostenibilidad del Plan Nacional de Cultura "Hacia una ciudadanía democrática cultural", estableciendo la circulación y el intercambio cultural como ejes estratégicos de política pública territorial.',
  },
  {
    year: '2008',
    titulo: 'Ley 1185 de 2008',
    subtitulo: 'Patrimonio cultural de la nación',
    descripcion:
      'Modifica y adiciona la Ley General de Cultura, fortaleciendo el régimen de protección del patrimonio cultural. Amplía las competencias del Ministerio para la gestión, circulación y valoración del patrimonio cultural inmaterial y material en todo el territorio.',
  },
  {
    year: '2015',
    titulo: 'Decreto 1080 de 2015',
    subtitulo: 'Decreto Único Reglamentario del Sector Cultura',
    descripcion:
      'Compila y unifica la normatividad reglamentaria vigente del sector cultura. Regula los mecanismos de fomento, circulación, formación artística y participación ciudadana en el ecosistema cultural colombiano.',
  },
  {
    year: '2018',
    titulo: 'Decreto 2120 de 2018',
    subtitulo: 'Sistema Nacional de Cultura',
    descripcion:
      'Reglamenta la organización, funcionamiento y articulación de los subsistemas del Sistema Nacional de Cultura. Define los espacios de participación ciudadana, la gobernanza territorial y las responsabilidades institucionales en procesos de circulación cultural.',
  },
  {
    year: '2022',
    titulo: 'Plan Nacional de Desarrollo 2022–2026',
    subtitulo: '"Colombia, potencia mundial de la vida"',
    descripcion:
      'Incorpora la circulación cultural como eje de desarrollo territorial y equidad. Establece metas para la descentralización del acceso a bienes y servicios culturales y el fortalecimiento de redes culturales en todo el territorio nacional.',
  },
]

const SNC_CARDS: SncCard[] = [
  {
    inicial: 'SNC',
    titulo: '¿Qué es el SNC?',
    descripcion:
      'Es el conjunto articulado de agentes, instituciones, infraestructuras, recursos, redes, públicos, procesos y prácticas que facilitan la movilidad, visibilidad y sostenibilidad de las expresiones culturales, artísticas y de los saberes en todo el territorio nacional y su proyección internacional.',
  },
  {
    inicial: 'PS',
    titulo: 'Propósito del SNC',
    descripcion:
      'Promover el derecho a la circulación cultural mediante la creación de condiciones equitativas para que los diferentes actores del sector accedan a espacios, plataformas y oportunidades de proyección, tanto en ámbitos locales y regionales, como en escenarios nacionales e internacionales. Así mismo, ampliar el acceso de los públicos y de las comunidades a las expresiones culturales, fortaleciendo el encuentro, la apropiación social, el intercambio y la participación de los territorios.',
  },
  {
    inicial: 'DS',
    titulo: 'Líneas de desarrollo del Sistema Nacional de Circulación',
    lineas: [
      'Colombia en movimiento. Fortalecimiento de procesos de movilidad y acceso a la circulación cultural.',
      'Culturas, artes, saberes y memorias itinerantes. Fomento a la circulación del conocimiento, la educación artística, el patrimonio, los saberes, las culturas, las artes y la memoria.',
      'Trama, pulsos y territorios. Consolidación de redes y circuitos de circulación.',
      'Culturas y economías que cuidan. Sostenibilidad de la circulación cultural.',
    ],
  },
]

@Component({
  selector: 'app-home-landing',
  imports: [MapaCirculacion, CirculacionMovil, Ecosistema],
  templateUrl: './home-landing.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HomeLanding {
  /** Equivale a la prop `onOpenInternacional` de React. */
  readonly abrirInternacional = output<void>()

  protected readonly esMovil = inject(Pantalla).esMovil
  /** El mapa de escritorio espera su hoja de estilos antes de crearse. */
  protected readonly estilosLeafletListos = inject(EstilosLeaflet).listos

  protected readonly marcoItems = MARCO_ITEMS
  protected readonly sncCards = SNC_CARDS

  protected readonly marcoActivo = signal(0)

  protected irA(idx: number): void {
    if (idx < 0 || idx >= MARCO_ITEMS.length) return
    this.marcoActivo.set(idx)
  }

  protected alPresionarTecla(evento: KeyboardEvent, idx: number): void {
    if (evento.key === 'Enter' || evento.key === ' ') {
      evento.preventDefault()
      this.irA(idx)
    }
  }

}
