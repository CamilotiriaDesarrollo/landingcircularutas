import { CIRCUITOS_PROPUESTOS, type CircuitoPropuesto } from '../../data/circuitosPropuestos'

export type SeleccionGrafo = { tipo: 'circuito'; id: string } | { tipo: 'municipio'; id: number }

export interface MunicipioGrafo {
  divipola: number
  nombre: string
  circuitos: CircuitoPropuesto[]
  regiones: string[]
}

export interface ConexionCircuitos {
  circuito: CircuitoPropuesto
  municipios: MunicipioGrafo[]
  municipiosTexto: string
  espaciosCompartidos: string[]
}

export interface GrafoCircuitosDatos {
  circuitos: CircuitoPropuesto[]
  municipios: MunicipioGrafo[]
  municipiosCompartidos: MunicipioGrafo[]
  circuitoPorId: Map<string, CircuitoPropuesto>
  municipioPorId: Map<number, MunicipioGrafo>
  conexionesPorCircuito: Map<string, ConexionCircuitos[]>
}

/** Una arista solo existe cuando dos circuitos comparten un DIVIPOLA real. */
export function crearGrafoCircuitos(circuitos: CircuitoPropuesto[]): GrafoCircuitosDatos {
  const porMunicipio = new Map<
    number,
    { nombre: string; circuitos: Map<string, CircuitoPropuesto> }
  >()
  for (const circuito of circuitos) {
    for (const parada of circuito.municipios) {
      const registro = porMunicipio.get(parada.divipola) ?? {
        nombre: parada.nombre,
        circuitos: new Map<string, CircuitoPropuesto>(),
      }
      registro.circuitos.set(circuito.id, circuito)
      porMunicipio.set(parada.divipola, registro)
    }
  }

  const municipios = [...porMunicipio.entries()].map(([divipola, registro]) => {
    const participantes = [...registro.circuitos.values()]
    return {
      divipola,
      nombre: registro.nombre,
      circuitos: participantes,
      regiones: [...new Set(participantes.map(c => c.region))],
    }
  })
  const municipioPorId = new Map(municipios.map(m => [m.divipola, m]))
  const circuitoPorId = new Map(circuitos.map(c => [c.id, c]))
  const relaciones = new Map<string, Map<string, Set<number>>>()

  for (const municipio of municipios) {
    const participantes = municipio.circuitos
    for (let i = 0; i < participantes.length; i++) {
      for (let j = i + 1; j < participantes.length; j++) {
        const a = participantes[i].id
        const b = participantes[j].id
        for (const [origen, destino] of [
          [a, b],
          [b, a],
        ]) {
          const vecinos = relaciones.get(origen) ?? new Map<string, Set<number>>()
          const compartidos = vecinos.get(destino) ?? new Set<number>()
          compartidos.add(municipio.divipola)
          vecinos.set(destino, compartidos)
          relaciones.set(origen, vecinos)
        }
      }
    }
  }

  const conexionesPorCircuito = new Map<string, ConexionCircuitos[]>()
  for (const circuito of circuitos) {
    const conexiones = [...(relaciones.get(circuito.id) ?? new Map()).entries()].map(
      ([id, divipolas]) => {
        const vecino = circuitoPorId.get(id)!
        const municipiosComunes = [...divipolas].map(divipola => municipioPorId.get(divipola)!)
        const espaciosCompartidos = municipiosComunes.flatMap(municipio => {
          const paradaA = circuito.municipios.find(m => m.divipola === municipio.divipola)
          const paradaB = vecino.municipios.find(m => m.divipola === municipio.divipola)
          return paradaA?.espacioId && paradaA.espacioId === paradaB?.espacioId
            ? [paradaA.espacioId]
            : []
        })
        return {
          circuito: vecino,
          municipios: municipiosComunes,
          municipiosTexto: municipiosComunes.map(m => m.nombre).join(', '),
          espaciosCompartidos: [...new Set(espaciosCompartidos)],
        }
      }
    )
    conexiones.sort(
      (a, b) =>
        b.espaciosCompartidos.length - a.espaciosCompartidos.length ||
        b.municipios.length - a.municipios.length ||
        a.circuito.nombre.localeCompare(b.circuito.nombre, 'es')
    )
    conexionesPorCircuito.set(circuito.id, conexiones)
  }

  return {
    circuitos,
    municipios,
    municipiosCompartidos: municipios.filter(m => m.circuitos.length > 1),
    circuitoPorId,
    municipioPorId,
    conexionesPorCircuito,
  }
}

export const GRAFO_CIRCUITOS = crearGrafoCircuitos(CIRCUITOS_PROPUESTOS)
