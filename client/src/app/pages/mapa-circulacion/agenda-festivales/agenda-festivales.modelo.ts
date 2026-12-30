// Datos y reglas de la Agenda de festivales que no dependen del mapa: tipos,
// colores por tema, filtros de fecha y textos de las tarjetas. Los comparten
// la Agenda de escritorio (con Leaflet) y la de teléfono (sin mapa), así que
// las dos cuentan y ordenan exactamente igual.

export interface Festival {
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

export type EstadoAgenda = 'todos' | 'pendientes' | 'pasados'

export const RUTA_FESTIVALES = '/data/festivales2026.json'

export const MESES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
]
export const COLORES: Record<string, string> = {
  'Tradición y folclor': '#c65b16',
  'Festival cultural y comunitario': '#7443e7',
  Música: '#e02c79',
  'Literatura y libro': '#099fe5',
  'Cine y audiovisual': '#6554d7',
  'Feria y exposición': '#d18d00',
  Gastronomía: '#cf6b26',
  'Religioso y patronal': '#746596',
  'Festividades y saberes indígenas': '#008d80',
  Danza: '#b2389a',
  'Teatro y artes escénicas': '#7b45e2',
  'Artes visuales y artesanías': '#00918b',
}
export const colorCategoria = (categoria: string): string => COLORES[categoria] ?? '#7443e7'

export function fechaLegible(iso: string): string {
  const [anio, mes, dia] = iso.split('-').map(Number)
  return `${dia} de ${MESES[mes - 1].toLowerCase()} de ${anio}`
}
export function fechaLocal(): string {
  const hoy = new Date()
  return `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}-${String(hoy.getDate()).padStart(2, '0')}`
}
export function coincideEstado(e: Festival, estado: EstadoAgenda, hoy: string): boolean {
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
export function coincideMes(e: Festival, mes: number): boolean {
  if (!mes) return true
  if (e.fechaInicio) {
    const inicio = `2026-${String(mes).padStart(2, '0')}-01`
    const fin = `2026-${String(mes).padStart(2, '0')}-${new Date(2026, mes, 0).getDate()}`
    return e.fechaInicio <= fin && (e.fechaFin ?? e.fechaInicio) >= inicio
  }
  return e.mesReferencia === mes
}
export function ordenarEventos(a: Festival, b: Festival): number {
  const ma = a.fechaInicio ? Number(a.fechaInicio.slice(5, 7)) : (a.mesReferencia ?? 13)
  const mb = b.fechaInicio ? Number(b.fechaInicio.slice(5, 7)) : (b.mesReferencia ?? 13)
  return (
    ma - mb ||
    (a.fechaInicio ?? '').localeCompare(b.fechaInicio ?? '') ||
    a.nombre.localeCompare(b.nombre, 'es')
  )
}
export function escapar(value: string): string {
  return value.replace(
    /[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c
  )
}

// ── Textos de la tarjeta ─────────────────────────────────────
export function textoFecha(e: Festival): string {
  if (e.precision === 'Día ritual calculado' && e.fechaInicio)
    return `${fechaLegible(e.fechaInicio)} · cálculo ritual, verificar con la comunidad`
  if (e.fechaInicio)
    return e.fechaFin && e.fechaFin !== e.fechaInicio
      ? `${fechaLegible(e.fechaInicio)} – ${fechaLegible(e.fechaFin)}`
      : fechaLegible(e.fechaInicio)
  if (e.mesReferencia)
    return `${MESES[e.mesReferencia - 1]} de 2026 · mes de referencia, día por confirmar`
  return 'Fecha de 2026 por precisar'
}
export function diaCard(e: Festival): string {
  return e.fechaInicio ? String(Number(e.fechaInicio.slice(8, 10))) : '—'
}
export function mesCard(e: Festival): string {
  const mes = e.fechaInicio ? Number(e.fechaInicio.slice(5, 7)) : e.mesReferencia
  return mes ? MESES[mes - 1].slice(0, 3).toLocaleUpperCase('es-CO') : '2026'
}
export function tipoFecha(e: Festival): string {
  return e.precision === 'Día ritual calculado'
    ? 'Día ritual calculado'
    : e.fechaInicio
      ? 'Fecha publicada'
      : e.mesReferencia
        ? 'Mes estimado'
        : 'Sin fecha precisa'
}
export function esFechaPublicada(e: Festival): boolean {
  return e.precision === 'Día/intervalo publicado'
}
export function enlaceSeguro(url: string | null): string | null {
  if (!url) return null
  try {
    const parsed = new URL(url)
    return ['http:', 'https:'].includes(parsed.protocol) ? parsed.href : null
  } catch {
    return null
  }
}
