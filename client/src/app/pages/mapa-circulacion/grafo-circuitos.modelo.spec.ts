import { describe, expect, it } from 'vitest'
import { GRAFO_CIRCUITOS } from './grafo-circuitos.modelo'

describe('red de circuitos propuestos', () => {
  it('construye conexiones territoriales comprobables sin enlazar por región solamente', () => {
    expect(GRAFO_CIRCUITOS.circuitos).toHaveLength(88)
    expect(GRAFO_CIRCUITOS.municipios).toHaveLength(170)
    expect(GRAFO_CIRCUITOS.municipiosCompartidos).toHaveLength(74)
    const pares =
      [...GRAFO_CIRCUITOS.conexionesPorCircuito.values()].reduce(
        (total, conexiones) => total + conexiones.length,
        0
      ) / 2
    expect(pares).toBe(111)
    expect(
      [...GRAFO_CIRCUITOS.conexionesPorCircuito.values()].filter(conexiones => !conexiones.length)
    ).toHaveLength(13)
  })

  it('explica las coincidencias con municipios y sedes de referencia concretos', () => {
    const cali = GRAFO_CIRCUITOS.municipioPorId.get(76001)
    expect(cali?.circuitos).toHaveLength(5)
    expect(new Set(cali?.circuitos.map(c => c.tipoCircuito)).size).toBe(5)

    const conexion = GRAFO_CIRCUITOS.conexionesPorCircuito
      .get('bajo-sinu-lecturas')
      ?.find(c => c.circuito.id === 'nodo-de-mercados-del-caribe-mercados')
    expect(conexion?.municipiosTexto).toContain('Lorica')
    expect(conexion?.espaciosCompartidos).toContain('esp-1300')
  })
})
