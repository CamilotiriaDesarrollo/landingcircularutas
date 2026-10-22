import { useEffect, useRef, useState } from 'react'

/**
 * Dispara a demanda el scraper de convocatorias y muestra el progreso.
 *
 * Solo se renderiza en desarrollo (`import.meta.env.DEV`), igual que el panel
 * de anotaciones en `App.tsx`. El motivo no es estético: la API escucha solo
 * en loopback y todavía no tiene autenticación, así que en producción —donde
 * el front es estático en Vercel— no hay a quién llamar. Habilitarlo en
 * producción exige antes LDAP/SSO y Ethical Hacking (DI-GSI-010).
 *
 * El botón NO publica nada: el scraper deja un Excel de cola que una persona
 * tiene que aprobar, y publicar es otro comando que no está expuesto por HTTP.
 */

const INTERVALO_MS = 3000
const ESTADOS_FINALES = ['terminada', 'fallida']

type Corrida = {
  id: string
  estado: string
  mensaje?: string
  codigoSalida?: number | null
  salida?: string[]
}

export default function BotonBuscarConvocatorias() {
  const [corrida, setCorrida] = useState<Corrida | null>(null)
  const [error, setError] = useState('')
  const temporizador = useRef<number | null>(null)

  const corriendo = corrida !== null && !ESTADOS_FINALES.includes(corrida.estado)

  useEffect(() => {
    return () => {
      if (temporizador.current !== null) window.clearTimeout(temporizador.current)
    }
  }, [])

  async function consultar(id: string) {
    try {
      const r = await fetch(`/api/internacional/corridas/${id}`)
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      const datos = (await r.json()) as Corrida
      setCorrida(datos)
      if (!ESTADOS_FINALES.includes(datos.estado)) {
        temporizador.current = window.setTimeout(() => void consultar(id), INTERVALO_MS)
      }
    } catch {
      setError('Se perdió el contacto con la API. ¿Sigue corriendo el backend?')
      setCorrida(null)
    }
  }

  async function buscar() {
    setError('')
    try {
      const r = await fetch('/api/internacional/scrape', { method: 'POST' })
      if (r.status === 409) {
        setError('Ya hay una corrida en curso.')
        return
      }
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      const datos = (await r.json()) as Corrida
      setCorrida(datos)
      temporizador.current = window.setTimeout(() => void consultar(datos.id), INTERVALO_MS)
    } catch {
      setError('No se pudo iniciar la corrida. Levanta el backend (dotnet run en server/).')
    }
  }

  const salida = corrida?.salida ?? []
  const ultimaLinea = salida.length > 0 ? salida[salida.length - 1] : ''

  return (
    <div className="int-scraper">
      <button
        className="int-clear-btn"
        onClick={() => void buscar()}
        disabled={corriendo}
        aria-busy={corriendo}
      >
        {corriendo ? 'Buscando…' : '⟳ Buscar nuevas convocatorias'}
      </button>

      {error && (
        <p className="int-scraper__nota int-scraper__nota--error" role="alert">
          {error}
        </p>
      )}

      {corrida && !error && (
        <p className="int-scraper__nota" role="status" aria-live="polite">
          {corrida.estado === 'terminada'
            ? (corrida.mensaje ?? 'Corrida terminada.')
            : corrida.estado === 'fallida'
              ? (corrida.mensaje ?? 'La corrida falló.')
              : ultimaLinea || 'Consultando fuentes…'}
        </p>
      )}
    </div>
  )
}
