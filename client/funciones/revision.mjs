/**
 * La revisión de convocatorias desde la página: lo que hay detrás de
 * /api/internacional/pendientes y /api/internacional/revision.
 *
 * La página lista lo que falta decidir (`cola/pendientes.json` en la rama
 * `corridas`) y manda lo que decidió el equipo. Aquí se valida y se pasa al
 * workflow publicar-revision.yml, que lo publica con el mismo `publicar` de
 * siempre y Vercel despliega el resultado. Python vuelve a validar todo: esta
 * capa existe para responder rápido y en claro, no como única defensa.
 *
 * Mismas reglas que corridas.mjs: la clave del equipo en cada ruta y el token
 * de GitHub solo aquí. Al token le bastan los permisos que ya tenía (Actions:
 * escritura para lanzar el workflow, Contents: lectura para leer la cola).
 */

import { disparar, ejecucion, jsonDeRama } from './corridas.mjs'

const WORKFLOW_REVISION = 'publicar-revision.yml'
const HASH = /^[0-9a-f]{16}$/
const REVISOR = /^\p{L}[\p{L}\p{N} .'_-]{1,59}$/u
const DECISIONES = new Set(['aprobada', 'rechazada'])
const MAX_DECISIONES = 200
// GitHub admite 65 535 caracteres entre todas las entradas de un workflow_dispatch.
const MAX_JSON = 60000

/** Lo que la página necesita de cada pendiente: el resumen, sin la fila entera del Excel. */
export async function pendientes(token) {
  const datos = await jsonDeRama(token, 'cola/pendientes.json')
  return {
    actualizado: datos?.actualizado ?? null,
    regiones: datos?.regiones ?? [],
    paises: datos?.paises ?? [],
    items: (datos?.items ?? []).map(({ fila: _fila, ...resumen }) => resumen),
  }
}

/** El cuerpo JSON de la petición. Vercel suele traerlo ya leído; si no, se lee con tope. */
export async function leerJson(req, tope = 64 * 1024) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body
  let texto = typeof req.body === 'string' ? req.body : ''
  if (!texto && Buffer.isBuffer(req.body)) texto = req.body.toString('utf8')
  if (!texto) {
    const partes = []
    let largo = 0
    for await (const parte of req) {
      largo += parte.length
      if (largo > tope) return null
      partes.push(parte)
    }
    texto = Buffer.concat(partes).toString('utf8')
  }
  if (texto.length > tope) return null
  try {
    return JSON.parse(texto)
  } catch {
    return null
  }
}

/** { revisor, decisiones (JSON) } listo para el workflow, o { error } para la página. */
export function validarRevision(cuerpo) {
  const revisor =
    typeof cuerpo?.revisor === 'string' ? cuerpo.revisor.trim().replace(/\s+/g, ' ') : ''
  if (!REVISOR.test(revisor)) {
    return { error: 'Escribe el nombre de quien revisa (de 2 a 60 letras).' }
  }
  const lista = cuerpo?.decisiones
  if (!Array.isArray(lista) || lista.length === 0) {
    return { error: 'No marcaste ninguna convocatoria.' }
  }
  if (lista.length > MAX_DECISIONES) {
    return { error: `Son más de ${MAX_DECISIONES} decisiones de una vez: publícalas por partes.` }
  }
  const decisiones = []
  for (const d of lista) {
    if (!HASH.test(String(d?.hash ?? '')) || !DECISIONES.has(d?.decision)) {
      return { error: 'Una de las decisiones no es válida. Recarga la página y vuelve a marcarla.' }
    }
    const limpia = { hash: d.hash, decision: d.decision }
    for (const campo of ['region', 'pais']) {
      const valor = typeof d[campo] === 'string' ? d[campo].trim() : ''
      if (valor) limpia[campo] = valor.slice(0, 80)
    }
    decisiones.push(limpia)
  }
  const json = JSON.stringify(decisiones)
  if (json.length > MAX_JSON) {
    return { error: 'Son demasiadas decisiones de una vez: publícalas por partes.' }
  }
  return { revisor, decisiones: json }
}

export const dispararRevision = (token, { revisor, decisiones }) =>
  disparar(token, {
    workflow: WORKFLOW_REVISION,
    prefijo: 'rev',
    inputs: { revisor, decisiones },
  })

/**
 * Cómo va una publicación y, al terminar, lo que dejó en
 * `cola/ultima-revision.json`. Ese archivo es de la última publicación, que
 * puede ser de otra persona: solo se usa si su origen es el de esta ejecución,
 * que va en el título.
 */
export async function estadoRevision(token, id) {
  const ej = await ejecucion(token, id, WORKFLOW_REVISION)
  if (!ej) return null
  const { run, pasos, salida } = ej
  const estado = {
    id: String(run.id),
    estado: 'pendiente',
    mensaje: '',
    detalle: [],
    aprobadas: 0,
    rechazadas: 0,
    enlace: run.html_url,
    salida,
  }

  if (run.status === 'in_progress') {
    estado.estado = 'corriendo'
    if (!salida.length) salida.push('Arrancando en GitHub Actions…')
    return estado
  }
  if (run.status !== 'completed') {
    // Comparte turno con la corrida del scraper: si hay una en curso, espera.
    salida.push('En cola en GitHub Actions…')
    return estado
  }

  const resultado = await jsonDeRama(token, 'cola/ultima-revision.json')
  if (resultado?.origen && (run.display_title || '').includes(`(${resultado.origen})`)) {
    estado.estado = resultado.estado === 'error' ? 'fallida' : 'terminada'
    estado.mensaje = resultado.mensaje ?? ''
    estado.detalle = Array.isArray(resultado.detalle) ? resultado.detalle : []
    estado.aprobadas = resultado.aprobadas ?? 0
    estado.rechazadas = resultado.rechazadas ?? 0
  } else if (run.conclusion === 'success') {
    estado.estado = 'terminada'
    estado.mensaje = 'Publicación terminada.'
  } else {
    estado.estado = 'fallida'
    const roto = pasos.find(p => p.conclusion === 'failure')
    estado.mensaje =
      run.conclusion === 'cancelled'
        ? 'La publicación se canceló en GitHub Actions.'
        : `La publicación falló${roto ? ` en «${roto.name}»` : ''}. Detalle en GitHub Actions.`
  }
  return estado
}
