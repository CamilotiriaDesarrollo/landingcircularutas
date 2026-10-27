// GET /api/internacional/ultima — la corrida más reciente que dejó Excel en la rama `corridas`.
import {
  autorizar,
  manejar,
  responder,
  soloMetodo,
  ultimaCorrida,
} from '../../funciones/corridas.mjs'

export default manejar(async (req, res) => {
  if (!soloMetodo(req, res, 'GET')) return
  const token = await autorizar(req, res)
  if (!token) return

  const ultima = await ultimaCorrida(token)
  if (!ultima?.excel) {
    responder(res, 404, { mensaje: 'Todavía no hay ninguna corrida con Excel de cola.' })
    return
  }
  responder(res, 200, {
    carpeta: ultima.carpeta,
    fecha: ultima.fecha,
    totales: ultima.totales ?? null,
    hayExcel: true,
  })
})
