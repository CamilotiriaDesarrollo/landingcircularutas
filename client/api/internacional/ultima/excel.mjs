// GET /api/internacional/ultima/excel — descarga el Excel de cola de la corrida más reciente.
import {
  autorizar,
  enviarExcel,
  excelDe,
  manejar,
  responder,
  soloMetodo,
  ultimaCorrida,
} from '../../../funciones/corridas.mjs'

export default manejar(async (req, res) => {
  if (!soloMetodo(req, res, 'GET')) return
  const token = await autorizar(req, res)
  if (!token) return

  const excel = await excelDe(token, await ultimaCorrida(token))
  if (!excel) {
    responder(res, 404, { mensaje: 'Todavía no hay ninguna corrida con Excel de cola.' })
    return
  }
  enviarExcel(res, excel)
})
