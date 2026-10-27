// POST /api/internacional/scrape — pide una corrida del scraper en GitHub Actions.
// Mismo contrato que ConvocatoriasController.Scrape de la API .NET: 202 con el id,
// o 409 con el id de la que ya está en curso.
import {
  autorizar,
  corridaActiva,
  disparar,
  manejar,
  responder,
  soloMetodo,
} from '../../funciones/corridas.mjs'

export default manejar(async (req, res) => {
  if (!soloMetodo(req, res, 'POST')) return
  const token = await autorizar(req, res)
  if (!token) return

  const activa = await corridaActiva(token)
  if (activa) {
    responder(res, 409, { mensaje: 'Ya hay una corrida en curso.', id: String(activa.id) })
    return
  }
  const id = await disparar(token)
  if (!id) {
    responder(res, 502, {
      mensaje: 'GitHub aceptó la corrida pero no aparece todavía. Recarga en un minuto.',
    })
    return
  }
  responder(res, 202, { id, estado: 'pendiente', inicio: new Date().toISOString() })
})
