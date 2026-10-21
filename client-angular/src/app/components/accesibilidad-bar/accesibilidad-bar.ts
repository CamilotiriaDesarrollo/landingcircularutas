import { ChangeDetectionStrategy, Component, signal } from '@angular/core'

const TAMANOS = ['14px', '16px', '18px', '20px']

@Component({
  selector: 'app-accesibilidad-bar',
  templateUrl: './accesibilidad-bar.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AccesibilidadBar {
  protected readonly altoContraste = signal(false)
  private readonly tamanoTexto = signal(0)

  protected alternarContraste(): void {
    const siguiente = !this.altoContraste()
    this.altoContraste.set(siguiente)
    document.documentElement.classList.toggle('high-contrast', siguiente)
  }

  protected cambiarTexto(delta: number): void {
    // DIVERGENCIA INTENCIONAL respecto a React: allí "Restablecer" llamaba a
    // changeFont(0), que con el clamp daba `fontSize + 0` — es decir, no hacía
    // nada. Aquí delta 0 sí vuelve al tamaño base, que es lo que el botón dice.
    const siguiente = delta === 0 ? 0 : Math.min(2, Math.max(-1, this.tamanoTexto() + delta))
    this.tamanoTexto.set(siguiente)
    document.documentElement.style.fontSize = TAMANOS[siguiente + 1]
  }
}
