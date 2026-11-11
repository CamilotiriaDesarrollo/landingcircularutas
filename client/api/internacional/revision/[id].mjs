// GET /api/internacional/revision/{id} — cómo va una publicación pedida desde la página.
import {
  autorizar,
  idDeCorrida,
  manejar,
  responder,
  soloMetodo,
} from '../../../funciones/corridas.mjs'
import { estadoRevision } from '../../../funciones/revision.mjs'

export default manejar(async (req, res) => {
  if (!soloMetodo(req, res, 'GET')) return
  const token = await autorizar(req, res)
  if (!token) return

  const id = idDeCorrida(req, 'revision')
  const estado = id ? await estadoRevision(token, id) : null
  if (!estado) {
    responder(res, 404, { mensaje: 'No existe esa publicación.' })
    return
  }
  responder(res, 200, estado)
})
