// Reglas de la Ventana Internacional que no dependen del mapa: de dónde sale
// el dataset, cómo se agrupan las convocatorias por región y los textos de
// cada tarjeta. Las usan la página de escritorio (con el mapa mundial de
// Leaflet) y la de teléfono (lista sin mapa), así que ambas muestran lo mismo.
import {
  COLOR_REGION_DESCONOCIDA,
  REGION_COLORS,
  REGIONES,
  type EventoInternacional,
} from '@/data/eventosInternacionales'

/** Dataset publicado por el scraper tras la aprobación humana.
 *
 *  Es el MISMO archivo que consume el front de React: publicar en uno y no en
 *  el otro es como se desincronizan los datasets. El array embebido en
 *  `@/data` queda como respaldo si el JSON todavía no está publicado. */
export const RUTA_DATASET = '/data/eventosInternacionales.json'

const RESUMENES_SIN_AREA: Record<string, string> = {
  'ei-059': 'Cine realizado por mujeres',
  'ei-068': 'Teatro ecológico para jóvenes',
  'ei-069': 'Formación en artes escénicas',
  'ei-070': 'Ciudades y representaciones culturales',
}

export interface FiltrosVentana {
  tipo: string
  estado: string
  modalidad: string
  pais: string
}

/**
 * Abiertas o cerradas. «Cerrada» es exactamente `estado === 'Finalizado'`; lo
 * demás —«Próximo», «En curso», convocatorias anuales o periódicas y las que
 * no declaran estado— cuenta como abierta (ver la explicación completa en la
 * página de escritorio).
 */
export function separarPorSolapa(eventos: readonly EventoInternacional[]): {
  abiertas: EventoInternacional[]
  cerradas: EventoInternacional[]
} {
  const cerradas = eventos.filter(e => e.estado === 'Finalizado')
  const abiertas = eventos.filter(e => e.estado !== 'Finalizado')
  return { abiertas, cerradas }
}

/** Los filtros de la barra: un filtro vacío no restringe nada. */
export function filtrarEventos(
  base: readonly EventoInternacional[],
  f: FiltrosVentana
): EventoInternacional[] {
  return base.filter(e => {
    if (f.tipo && e.tipo !== f.tipo) return false
    if (f.estado && e.estado !== f.estado) return false
    if (f.modalidad && e.modalidad !== f.modalidad) return false
    if (f.pais && e.pais !== f.pais) return false
    return true
  })
}

/** Agrupación de la lista filtrada por región, para el acordeón. */
export interface GrupoRegion {
  region: string
  color: string
  evs: EventoInternacional[]
}

/** Trae el JSON publicado; `null` si no está y hay que quedarse con el embebido. */
export async function cargarDatasetPublicado(): Promise<EventoInternacional[] | null> {
  try {
    const respuesta = await fetch(RUTA_DATASET)
    if (!respuesta.ok) throw new Error(`HTTP ${respuesta.status}`)
    const datos = (await respuesta.json()) as EventoInternacional[]
    return Array.isArray(datos) && datos.length > 0 ? datos : null
  } catch {
    // Sin JSON publicado la página sigue funcionando con los datos embebidos.
    return null
  }
}

/**
 * Los eventos agrupados por región, en el orden del catálogo.
 *
 * DIVERGENCIA INTENCIONAL respecto a React: allí el JSX hacía
 * `REGIONES.map(...)`, así que un evento con una región fuera del catálogo
 * —o vacía— no caía en ningún grupo y **desaparecía de la lista sin
 * rastro**, aunque su pin sí saliera en el mapa. Pasó de verdad: las 3
 * primeras convocatorias publicadas por el scraper llegaron con `region: ''`
 * y la cabecera contaba 70 mientras la lista mostraba 67.
 *
 * Aquí los sobrantes van a un grupo visible al final. La página no debe
 * esconder datos que recibió: si el dato viene mal, que se vea que viene mal.
 */
export function agruparPorRegion(eventos: readonly EventoInternacional[]): GrupoRegion[] {
  const grupos: GrupoRegion[] = []
  const agrupados = new Set<EventoInternacional>()

  for (const region of REGIONES) {
    const evs = eventos.filter(e => e.region === region)
    if (evs.length === 0) continue
    evs.forEach(e => agrupados.add(e))
    grupos.push({ region, color: REGION_COLORS[region] ?? COLOR_REGION_DESCONOCIDA, evs })
  }

  const sueltos = eventos.filter(e => !agrupados.has(e))
  if (sueltos.length > 0) {
    grupos.push({
      region: 'Sin región asignada',
      color: COLOR_REGION_DESCONOCIDA,
      evs: sueltos,
    })
  }
  return grupos
}

export function colorEvento(ev: EventoInternacional): string {
  return REGION_COLORS[ev.region] ?? COLOR_REGION_DESCONOCIDA
}

/** `int-mod-badge--${ev.modalidad.toLowerCase().replace('í','i')}` del JSX. */
export function claseModalidad(ev: EventoInternacional): string {
  return `int-mod-badge int-mod-badge--${ev.modalidad.toLowerCase().replace('í', 'i')}`
}

export function ubicacionEvento(ev: EventoInternacional): string {
  const ciudad = ev.ciudad?.trim()
  const pais = ev.pais?.trim()
  return ciudad && ciudad !== pais ? `${ciudad}, ${pais}` : pais || 'Ubicación no publicada'
}

export function fechaEvento(ev: EventoInternacional): string {
  if (ev.fechaInicio) {
    return ev.fechaFin && ev.fechaFin !== ev.fechaInicio
      ? `Evento: ${ev.fechaInicio} → ${ev.fechaFin}`
      : `Evento: ${ev.fechaInicio}`
  }
  return ev.fechaLimite ? `Cierre: ${ev.fechaLimite}` : 'Fecha no publicada'
}

/** El catálogo no trae descripciones. La línea temática se construye solo
 * con campos publicados, sin atribuir al evento información inventada. */
export function resumenEvento(ev: EventoInternacional): string {
  const area = RESUMENES_SIN_AREA[ev.id] || ev.sector?.trim() || ev.disciplina?.trim()
  const tema = area?.split(/\s*[/;,]\s*/)[0]?.trim()
  return tema ? `Enfoque: ${tema}` : 'Encuentro cultural internacional'
}

/** Algunas fuentes guardan «www.» sin protocolo o varios enlaces en un campo. */
export function enlaceDe(fuente: string | null | undefined): string {
  const encontrado = fuente?.match(/https?:\/\/[^\s]+|www\.[^\s]+/i)?.[0]
  if (!encontrado) return ''
  const candidato = encontrado.replace(/[),.;]+$/, '')
  try {
    const url = new URL(/^www\./i.test(candidato) ? `https://${candidato}` : candidato)
    if (url.protocol === 'http:' || url.protocol === 'https:') return url.href
  } catch {
    // Una fuente sin URL válida no se convierte en un enlace roto.
  }
  return ''
}

export function enlacePrincipal(ev: EventoInternacional): string {
  for (const fuente of [ev.web, ev.inscripcion]) {
    const url = enlaceDe(fuente)
    if (url) return url
  }
  return ''
}
