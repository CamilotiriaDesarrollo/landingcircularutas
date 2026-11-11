// GET /api/internacional/pendientes — lo que falta decidir, de todas las corridas.
// Solo el resumen de cada convocatoria y los catálogos de región y país para corregir.
import { autorizar, manejar, responder, soloMetodo } from '../../funciones/corridas.mjs'
import { pendientes } from '../../funciones/revision.mjs'

export default manejar(async (req, res) => {
  if (!soloMetodo(req, res, 'GET')) return
  const token = await autorizar(req, res)
  if (!token) return

  responder(res, 200, await pendientes(token))
})
