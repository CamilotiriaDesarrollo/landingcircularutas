/**
 * La corrida del scraper en producción: lo que hay detrás de /api/internacional/
 * cuando la página está en Vercel.
 *
 * En local, esas rutas las atiende la API .NET (server/), que lanza el scraper
 * como un proceso de la misma máquina. En Vercel no hay máquina propia donde
 * correr una hora de Python con Chromium, así que el scraper corre en GitHub
 * Actions (.github/workflows/corrida-scraper.yml) y estas funciones solo lo
 * disparan, miran cómo va y entregan el Excel que dejó en la rama `corridas`.
 * El contrato de las respuestas es el mismo de la API .NET: el componente
 * `boton-buscar-convocatorias` no distingue con cuál habla.
 *
 * Seguridad, deliberada:
 * - Toda ruta exige la clave del equipo (`CLAVE_EQUIPO`, cabecera
 *   `X-Clave-Equipo`). Sin ella cualquiera podría lanzar corridas contra 146
 *   sitios ajenos o bajar la cola sin aprobar.
 * - El token de GitHub (`GITHUB_TOKEN_CORRIDAS`) vive solo aquí, nunca en el
 *   navegador. Basta uno de grano fino limitado a este repositorio, con
 *   Actions: lectura y escritura, y Contents: lectura.
 * - Nada viene del cliente salvo el id numérico de una corrida: ni ramas, ni
 *   rutas, ni argumentos para el scraper. La ruta del Excel sale del índice
 *   que escribió el workflow, nunca de la petición. La única excepción son
 *   las decisiones de la revisión (ver `revision.mjs`), que se validan aquí
 *   y otra vez en Python antes de tocar nada.
 */

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

const REPO = process.env.CORRIDAS_REPO || 'CamilotiriaDesarrollo/landingcircularutas'
const WORKFLOW = 'corrida-scraper.yml'
const RAMA = 'corridas'
const API = 'https://api.github.com'

const ACTIVOS = new Set(['queued', 'in_progress', 'waiting', 'requested', 'pending'])

export const TIPO_EXCEL = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

export function responder(res, estado, cuerpo) {
  res.statusCode = estado
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  // Es estado de una corrida, cambia a cada minuto: que ninguna caché lo guarde.
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify(cuerpo))
}

export function soloMetodo(req, res, metodo) {
  if (req.method === metodo) return true
  res.setHeader('Allow', metodo)
  responder(res, 405, { mensaje: `Usa ${metodo}.` })
  return false
}

const resumen = valor => createHash('sha256').update(String(valor)).digest()

/**
 * Un valor tal como quedó en el panel de Vercel, sin lo que se cuela al
 * pegarlo: espacios o saltos de línea en los extremos y un par de comillas
 * alrededor. Con eso la clave buena se rechazaba sin que nada lo explicara.
 */
const limpio = valor =>
  (valor ?? '')
    .trim()
    .replace(/^(["'])(.*)\1$/s, '$2')
    .trim()

/**
 * Comprueba la clave y devuelve el token de GitHub, o null si ya respondió.
 * La comparación es de tiempo constante (sobre el hash, para que las longitudes
 * coincidan), y un intento fallido tarda un poco más: no frena a nadie que
 * tenga la clave, y sí a quien pruebe claves en serie.
 */
export async function autorizar(req, res) {
  const clave = limpio(process.env.CLAVE_EQUIPO)
  const token = limpio(process.env.GITHUB_TOKEN_CORRIDAS)
  if (!clave || !token) {
    responder(res, 503, {
      mensaje:
        'La corrida en la nube no está configurada: faltan CLAVE_EQUIPO y ' +
        'GITHUB_TOKEN_CORRIDAS en las variables de entorno de Vercel.',
    })
    return null
  }
  const enviada = req.headers['x-clave-equipo']
  if (typeof enviada !== 'string' || !timingSafeEqual(resumen(enviada.trim()), resumen(clave))) {
    await new Promise(r => setTimeout(r, 800))
    responder(res, 401, { mensaje: 'Clave del equipo incorrecta.' })
    return null
  }
  // Ya con la clave verificada (el mensaje no sale a cualquiera): un token con
  // caracteres que no son ASCII imprimible no puede ir en una cabecera HTTP.
  // Pasa al pegar el token recortado que muestra GitHub («github_pat_…»).
  if (!/^[\x21-\x7e]+$/.test(token)) {
    responder(res, 503, {
      mensaje:
        'GITHUB_TOKEN_CORRIDAS no es un token válido: trae caracteres raros (¿se pegó ' +
        'recortado, con «…»?). Genera el token otra vez en GitHub, cópialo con su botón ' +
        'de copiar, pégalo completo en Vercel y vuelve a desplegar.',
    })
    return null
  }
  return token
}

/**
 * El id de la URL (`/corridas/123…`, `/revision/123…`). Solo dígitos: es lo
 * único que entra del cliente.
 */
export function idDeCorrida(req, segmento = 'corridas') {
  // Vercel lo da en `req.query.id` (la carpeta `[id]`); la URL es el respaldo.
  const delQuery = req.query?.id
  if (typeof delQuery === 'string') return /^\d{1,20}$/.test(delQuery) ? delQuery : null
  const m = new RegExp(`/${segmento}/(\\d{1,20})(?:/|$|\\?)`).exec(req.url || '')
  return m ? m[1] : null
}

class ErrorGitHub extends Error {
  constructor(estado, texto) {
    super(`GitHub respondió ${estado}: ${texto.slice(0, 200)}`)
    this.estado = estado
  }
}

async function gh(token, ruta, opciones = {}) {
  const r = await fetch(`${API}${ruta}`, {
    ...opciones,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'circulaturas-corridas',
      ...(opciones.headers || {}),
    },
  })
  if (!r.ok && r.status !== 404) throw new ErrorGitHub(r.status, await r.text())
  return r
}

/** Un archivo de la rama `corridas`: texto o bytes. null si no está. */
async function archivoDeRama(token, ruta, binario = false) {
  const segura = ruta.split('/').map(encodeURIComponent).join('/')
  const r = await gh(token, `/repos/${REPO}/contents/${segura}?ref=${RAMA}`, {
    headers: { Accept: 'application/vnd.github.raw+json' },
  })
  if (r.status === 404) return null
  return binario ? Buffer.from(await r.arrayBuffer()) : r.text()
}

export async function jsonDeRama(token, ruta) {
  const texto = await archivoDeRama(token, ruta)
  if (texto === null) return null
  try {
    return JSON.parse(texto)
  } catch {
    return null
  }
}

export const ultimaCorrida = token => jsonDeRama(token, 'ultima.json')

export async function corridaDelIndice(token, id) {
  const indice = await jsonDeRama(token, 'indice.json')
  return Array.isArray(indice) ? (indice.find(c => String(c.run_id) === id) ?? null) : null
}

/** Los bytes del Excel de una entrada del índice, con su nombre de archivo. */
export async function excelDe(token, entrada) {
  // La ruta la escribió el workflow; aun así se exige su forma, por si alguien
  // tocara la rama a mano.
  if (
    !entrada?.excel ||
    !/^salidas\/[\w-]+\/Convocatorias_nuevas_[\w-]+\.xlsx$/.test(entrada.excel)
  ) {
    return null
  }
  const bytes = await archivoDeRama(token, entrada.excel, true)
  return bytes ? { bytes, nombre: entrada.excel.split('/').pop() } : null
}

export function enviarExcel(res, { bytes, nombre }) {
  res.statusCode = 200
  res.setHeader('Content-Type', TIPO_EXCEL)
  res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`)
  res.setHeader('Cache-Control', 'no-store')
  res.end(bytes)
}

async function corridasRecientes(token, extra = '', workflow = WORKFLOW) {
  const r = await gh(token, `/repos/${REPO}/actions/workflows/${workflow}/runs?per_page=10${extra}`)
  if (r.status === 404) {
    throw new ErrorGitHub(404, `no existe el workflow ${workflow} en ${REPO}`)
  }
  return (await r.json()).workflow_runs ?? []
}

export async function corridaActiva(token) {
  return (await corridasRecientes(token)).find(c => ACTIVOS.has(c.status)) ?? null
}

/**
 * Pide una corrida y devuelve su id. GitHub puede devolverlo en la misma
 * respuesta (`return_run_details`); si no, se busca la corrida que acaba de
 * aparecer, que tarda uno o dos segundos en listarse.
 *
 * Por defecto es la del scraper; la revisión pide la de publicar con sus
 * propias entradas.
 */
export async function disparar(token, { workflow = WORKFLOW, prefijo = 'web', inputs = {} } = {}) {
  // Un origen único por petición: el workflow lo pone en el título de la
  // corrida, y así se reconoce la propia aunque otra persona haya pedido una
  // en el mismo segundo.
  const origen = `${prefijo}-${randomBytes(4).toString('hex')}`
  const pedir = cuerpo =>
    gh(token, `/repos/${REPO}/actions/workflows/${workflow}/dispatches`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ref: 'main', inputs: { ...inputs, origen }, ...cuerpo }),
    })
  let r
  try {
    r = await pedir({ return_run_details: true })
  } catch (e) {
    // Una versión de la API que no conozca el parámetro lo rechaza con 422:
    // se pide otra vez sin él y el id se busca en la lista.
    if (!(e instanceof ErrorGitHub && e.estado === 422)) throw e
    r = await pedir({})
  }
  if (r.status === 404) throw new ErrorGitHub(404, `no existe el workflow ${workflow}`)
  if (r.status === 200) {
    const datos = await r.json().catch(() => ({}))
    if (datos.workflow_run_id) return String(datos.workflow_run_id)
  }
  for (let intento = 0; intento < 8; intento++) {
    await new Promise(res => setTimeout(res, 1500))
    const nueva = (await corridasRecientes(token, '&event=workflow_dispatch', workflow)).find(c =>
      (c.display_title || '').includes(origen)
    )
    if (nueva) return String(nueva.id)
  }
  return null
}

const minutos = desde => Math.max(0, Math.round((Date.now() - Date.parse(desde)) / 60000))

/** Una ejecución de un workflow concreto y sus pasos, o null si no es de ese workflow. */
export async function ejecucion(token, id, workflow) {
  const r = await gh(token, `/repos/${REPO}/actions/runs/${id}`)
  if (r.status === 404) return null
  const run = await r.json()
  if (run.path && !run.path.endsWith(workflow)) return null

  const trabajos = await gh(token, `/repos/${REPO}/actions/runs/${id}/jobs`)
  const pasos = trabajos.ok ? ((await trabajos.json()).jobs?.[0]?.steps ?? []) : []
  const salida = []
  for (const p of pasos) {
    if (p.status === 'completed') salida.push(`✓ ${p.name}`)
    else if (p.status === 'in_progress') {
      salida.push(`${p.name}… (${minutos(p.started_at ?? run.run_started_at)} min)`)
    }
  }
  return { run, pasos, salida }
}

/**
 * El estado de una corrida con la forma de la API .NET: `pendiente`,
 * `corriendo`, `terminada` o `fallida`, y como «salida» los pasos del workflow
 * (la salida en vivo del proceso no se puede leer mientras corre).
 */
export async function estadoDe(token, id) {
  const ej = await ejecucion(token, id, WORKFLOW)
  if (!ej) return null
  const { run, pasos, salida } = ej

  const corrida = {
    id: String(run.id),
    estado: 'pendiente',
    inicio: run.run_started_at ?? run.created_at,
    mensaje: '',
    codigoSalida: null,
    carpeta: null,
    totales: null,
    hayExcel: false,
    enlace: run.html_url,
    salida,
  }

  if (run.status === 'in_progress') {
    corrida.estado = 'corriendo'
    if (!salida.length) salida.push('Arrancando la corrida en GitHub Actions…')
  } else if (run.status !== 'completed') {
    salida.push('En cola en GitHub Actions…')
  } else if (run.conclusion === 'success') {
    corrida.estado = 'terminada'
    const entrada = await corridaDelIndice(token, corrida.id)
    corrida.carpeta = entrada?.carpeta ?? null
    corrida.totales = entrada?.totales ?? null
    corrida.hayExcel = Boolean(entrada?.excel)
    corrida.mensaje = entrada
      ? `Corrida ${entrada.carpeta} terminada.`
      : 'Corrida terminada, pero no dejó su Excel en la rama corridas.'
  } else {
    corrida.estado = 'fallida'
    const roto = pasos.find(p => p.conclusion === 'failure')
    corrida.mensaje =
      run.conclusion === 'cancelled'
        ? 'La corrida se canceló en GitHub Actions.'
        : `La corrida falló${roto ? ` en «${roto.name}»` : ''}. Detalle en GitHub Actions.`
  }
  return corrida
}

/** Envuelve un manejador: un fallo de GitHub se responde con su causa, no con un 500 mudo. */
export function manejar(fn) {
  return async (req, res) => {
    try {
      await fn(req, res)
    } catch (e) {
      const estado = e instanceof ErrorGitHub ? 502 : 500
      responder(res, estado, {
        mensaje:
          e instanceof ErrorGitHub && (e.estado === 401 || e.estado === 403)
            ? 'GitHub rechazó el token (GITHUB_TOKEN_CORRIDAS): revisa que no haya vencido y sus permisos.'
            : `No se pudo hablar con GitHub: ${e.message}`,
      })
    }
  }
}
