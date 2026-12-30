import { Injectable, signal } from '@angular/core'

const TAMANOS = ['14px', '16px', '18px', '20px']

/**
 * Estado de las herramientas de accesibilidad. Vivía dentro de la barra
 * flotante; ahora lo comparten la barra (escritorio) y el panel del encabezado
 * (teléfono), así que contraste y tamaño de texto no se pierden al cruzar el
 * corte de pantalla.
 */
@Injectable({ providedIn: 'root' })
export class Accesibilidad {
  readonly altoContraste = signal(false)
  /** -1 (14 px) · 0 (16 px, base) · 1 (18 px) · 2 (20 px). */
  readonly tamanoTexto = signal(0)

  alternarContraste(): void {
    const siguiente = !this.altoContraste()
    this.altoContraste.set(siguiente)
    document.documentElement.classList.toggle('high-contrast', siguiente)
  }

  cambiarTexto(delta: number): void {
    // DIVERGENCIA INTENCIONAL respecto a React: allí "Restablecer" llamaba a
    // changeFont(0), que con el clamp daba `fontSize + 0` — es decir, no hacía
    // nada. Aquí delta 0 sí vuelve al tamaño base, que es lo que el botón dice.
    const siguiente = delta === 0 ? 0 : Math.min(2, Math.max(-1, this.tamanoTexto() + delta))
    this.tamanoTexto.set(siguiente)
    document.documentElement.style.fontSize = TAMANOS[siguiente + 1]
  }
}
