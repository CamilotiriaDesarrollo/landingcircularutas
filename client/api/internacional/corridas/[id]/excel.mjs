// GET /api/internacional/corridas/{id}/excel — el Excel de cola de una corrida concreta.
// El cliente manda solo el id; la ruta del archivo sale del índice de la rama.
import {
  autorizar,
  corridaDelIndice,
  enviarExcel,
  excelDe,
  idDeCorrida,
  manejar,
  responder,
  soloMetodo,
} from '../../../../funciones/corridas.mjs'

export default manejar(async (req, res) => {
  if (!soloMetodo(req, res, 'GET')) return
  const token = await autorizar(req, res)
  if (!token) return

  const id = idDeCorrida(req)
  const excel = id ? await excelDe(token, await corridaDelIndice(token, id)) : null
  if (!excel) {
    responder(res, 404, { mensaje: 'Esa corrida no dejó un Excel de cola.' })
    return
  }
  enviarExcel(res, excel)
})
