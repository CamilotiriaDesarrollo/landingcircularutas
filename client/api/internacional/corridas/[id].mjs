// GET /api/internacional/corridas/{id} — cómo va una corrida (id = el de GitHub Actions).
import {
  autorizar,
  estadoDe,
  idDeCorrida,
  manejar,
  responder,
  soloMetodo,
} from '../../../funciones/corridas.mjs'

export default manejar(async (req, res) => {
  if (!soloMetodo(req, res, 'GET')) return
  const token = await autorizar(req, res)
  if (!token) return

  const id = idDeCorrida(req)
  const corrida = id ? await estadoDe(token, id) : null
  if (!corrida) {
    responder(res, 404, { mensaje: `No hay una corrida con id ${id ?? '(inválido)'}.` })
    return
  }
  responder(res, 200, corrida)
})
