import { ChangeDetectionStrategy, Component, output, signal } from '@angular/core'
import { MapaCirculacion } from '@/pages/mapa-circulacion/mapa-circulacion'
import { Ecosistema } from '@/components/ecosistema/ecosistema'

interface MarcoItem {
  year: string
  titulo: string
  subtitulo: string
  descripcion: string
  /** Sin uso en la plantilla: se conserva igual que en React (ver reporte). */
  bg: string
}

interface EquipoItem {
  inicial: string
  titulo: string
  subtitulo: string
  descripcion: string
  detalle: string
  color: string
}

const MARCO_ITEMS: MarcoItem[] = [
  {
    year: '1997',
    titulo: 'Ley 397 de 1997',
    subtitulo: 'Ley General de Cultura',
    descripcion:
      'Establece los principios fundamentales de la cultura como derecho y bien público en Colombia. Define el Sistema Nacional de Cultura y los mecanismos para proteger, fomentar y difundir las expresiones culturales del país, reconociendo la circulación como eje del desarrollo cultural.',
    bg: 'linear-gradient(145deg, #16103a 0%, #2d1b6e 100%)',
  },
  {
    year: '2003',
    titulo: 'CONPES 3162 de 2003',
    subtitulo: 'Plan Nacional de Cultura 2001–2010',
    descripcion:
      'Define los lineamientos para la sostenibilidad del Plan Nacional de Cultura "Hacia una ciudadanía democrática cultural", estableciendo la circulación y el intercambio cultural como ejes estratégicos de política pública territorial.',
    bg: 'linear-gradient(145deg, #1a0e50 0%, #3d1fa8 100%)',
  },
  {
    year: '2008',
    titulo: 'Ley 1185 de 2008',
    subtitulo: 'Patrimonio cultural de la nación',
    descripcion:
      'Modifica y adiciona la Ley General de Cultura, fortaleciendo el régimen de protección del patrimonio cultural. Amplía las competencias del Ministerio para la gestión, circulación y valoración del patrimonio cultural inmaterial y material en todo el territorio.',
    bg: 'linear-gradient(145deg, #200d5c 0%, #4c1d95 100%)',
  },
  {
    year: '2015',
    titulo: 'Decreto 1080 de 2015',
    subtitulo: 'Decreto Único Reglamentario del Sector Cultura',
    descripcion:
      'Compila y unifica la normatividad reglamentaria vigente del sector cultura. Regula los mecanismos de fomento, circulación, formación artística y participación ciudadana en el ecosistema cultural colombiano.',
    bg: 'linear-gradient(145deg, #1e1060 0%, #3730a3 100%)',
  },
  {
    year: '2018',
    titulo: 'Decreto 2120 de 2018',
    subtitulo: 'Sistema Nacional de Cultura',
    descripcion:
      'Reglamenta la organización, funcionamiento y articulación de los subsistemas del Sistema Nacional de Cultura. Define los espacios de participación ciudadana, la gobernanza territorial y las responsabilidades institucionales en procesos de circulación cultural.',
    bg: 'linear-gradient(145deg, #2e1065 0%, #6d28d9 100%)',
  },
  {
    year: '2022',
    titulo: 'Plan Nacional de Desarrollo 2022–2026',
    subtitulo: '"Colombia, potencia mundial de la vida"',
    descripcion:
      'Incorpora la circulación cultural como eje de desarrollo territorial y equidad. Establece metas para la descentralización del acceso a bienes y servicios culturales y el fortalecimiento de redes culturales en todo el territorio nacional.',
    bg: 'linear-gradient(145deg, #1a0e58 0%, #5b21b6 100%)',
  },
]

const EQUIPO: EquipoItem[] = [
  {
    inicial: 'CC',
    titulo: 'Área de Circulación Cultural',
    subtitulo: 'Coordinación y estrategia nacional',
    descripcion:
      'Diseña y coordina la política de circulación cultural a nivel nacional, articulando actores, territorios y plataformas institucionales del Ministerio.',
    detalle:
      'Trabaja en estrecha colaboración con las secretarías de cultura departamentales y las casas de cultura municipales para garantizar que las estrategias de circulación lleguen a todos los rincones del país. Define los lineamientos técnicos, los indicadores de impacto y los estándares de calidad de la plataforma Circulaturas.',
    color: '#7C3AED',
  },
  {
    inicial: 'GT',
    titulo: 'Gestión Territorial',
    subtitulo: 'Redes regionales y agentes culturales',
    descripcion:
      'Fortalece las redes de agentes culturales en los territorios, facilitando intercambios, alianzas y rutas de circulación en todo Colombia.',
    detalle:
      'Opera a través de nodos regionales en las cinco macrorregiones del país: Caribe, Andina, Pacífico, Orinoquía y Amazonia. Acompaña a los gestores culturales locales en el registro y vinculación a los circuitos de circulación cultural, con énfasis especial en territorios con menor cobertura histórica.',
    color: '#6D28D9',
  },
  {
    inicial: 'SI',
    titulo: 'Sistemas de Información',
    subtitulo: 'Datos, tecnología y analítica cultural',
    descripcion:
      'Desarrolla y mantiene la infraestructura tecnológica de Circulaturas, garantizando la trazabilidad de datos culturales y la interoperabilidad con otros sistemas del Ministerio.',
    detalle:
      'Integra los sistemas SINIC, SipaWeb y la agenda cultural nacional en una plataforma unificada. Produce reportes de cobertura, indicadores de movilidad cultural y dashboards de analítica para la toma de decisiones. Lidera el cumplimiento de los estándares de accesibilidad NTC 5854.',
    color: '#4C1D95',
  },
]

@Component({
  selector: 'app-home-landing',
  imports: [MapaCirculacion, Ecosistema],
  templateUrl: './home-landing.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HomeLanding {
  /** Equivale a la prop `onOpenInternacional` de React. */
  readonly abrirInternacional = output<void>()

  protected readonly marcoItems = MARCO_ITEMS
  protected readonly equipo = EQUIPO

  protected readonly marcoActivo = signal(0)
  protected readonly equipoExpandido = signal<number | null>(null)

  protected irA(idx: number): void {
    if (idx < 0 || idx >= MARCO_ITEMS.length) return
    this.marcoActivo.set(idx)
  }

  /** React: `onKeyDown={e => e.key === 'Enter' && goTo(i)}` — sin preventDefault. */
  protected alPresionarTecla(evento: KeyboardEvent, idx: number): void {
    if (evento.key === 'Enter') this.irA(idx)
  }

  protected estaAbierto(idx: number): boolean {
    return this.equipoExpandido() === idx
  }

  protected alternarEquipo(idx: number): void {
    this.equipoExpandido.set(this.estaAbierto(idx) ? null : idx)
  }
}
