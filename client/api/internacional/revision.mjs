// POST /api/internacional/revision — publica lo que el equipo decidió en la página.
// Cuerpo: { revisor, decisiones: [{ hash, decision, region?, pais? }] }.
// Responde 202 con el id de la publicación en GitHub Actions, para seguirla.
import { autorizar, manejar, responder, soloMetodo } from '../../funciones/corridas.mjs'
import { dispararRevision, leerJson, validarRevision } from '../../funciones/revision.mjs'

export default manejar(async (req, res) => {
  if (!soloMetodo(req, res, 'POST')) return
  const token = await autorizar(req, res)
  if (!token) return

  const cuerpo = await leerJson(req)
  if (cuerpo === null) {
    responder(res, 400, { mensaje: 'La petición no trae decisiones legibles.' })
    return
  }
  const valida = validarRevision(cuerpo)
  if (valida.error) {
    responder(res, 400, { mensaje: valida.error })
    return
  }
  const id = await dispararRevision(token, valida)
  if (!id) {
    responder(res, 502, {
      mensaje: 'GitHub aceptó la publicación pero no aparece todavía. Recarga en un minuto.',
    })
    return
  }
  responder(res, 202, { id, estado: 'pendiente' })
})
