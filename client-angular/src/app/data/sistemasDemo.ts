import { LOGOS_INLINE } from './logos-inline'

export interface SistemaDemo {
  id: string
  sigla: string // texto fallback si no hay SVG
  descripcion: string // texto bajo el logo
  svgRaw?: string // SVG inline (heredado vía currentColor)
}

export const sistemasDemo: SistemaDemo[] = [
  // ── fijos (primeros FIXED_COUNT = 4) ──────────────────────
  {
    id: 'sinic',
    sigla: 'SNIC',
    descripcion: 'Sistema nacional de información cultural',
    svgRaw: LOGOS_INLINE['sinic'],
  },
  {
    id: 'sipa',
    sigla: 'SIPA',
    descripcion: 'Sistema de información de patrimonio y memoria',
    svgRaw: LOGOS_INLINE['sipa'],
  },
  {
    id: 'si-artes',
    sigla: 'SIA',
    descripcion: 'Sistema de información para las artes',
    svgRaw: LOGOS_INLINE['sia'],
  },
  { id: 'cineproyecto', sigla: 'CIN', descripcion: 'Cineproyecto' },
  // ── carrusel ──────────────────────────────────────────────
  { id: 'banco', sigla: 'BC', descripcion: 'Banco de Contenidos', svgRaw: LOGOS_INLINE['banco'] },
  {
    id: 'soy-cultura',
    sigla: 'SC',
    descripcion: 'Soy Cultura',
    svgRaw: LOGOS_INLINE['soyCultura'],
  },
  {
    id: 'estimulos',
    sigla: 'EST',
    descripcion: 'Programa Nacional de Estímulos',
    svgRaw: LOGOS_INLINE['estimulos'],
  },
  { id: 'artes-paz', sigla: 'APZ', descripcion: 'Artes para la Paz' },
  { id: 'gastro', sigla: 'GHC', descripcion: 'Gastroherencia Colombia' },
  { id: 'maguare', sigla: 'MAG', descripcion: 'Maguaré' },
  { id: 'maguared', sigla: 'MGD', descripcion: 'Maguared' },
  { id: 'concertacion', sigla: 'PNCC', descripcion: 'Programa Nacional de Concertación Cultural' },
  { id: 'reading', sigla: 'RC', descripcion: 'Reading Colombia' },
  { id: 'celebra', sigla: 'CLM', descripcion: 'Celebra la música' },
]
