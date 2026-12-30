import { ChangeDetectionStrategy, Component, inject } from '@angular/core'
import { Accesibilidad } from '@/services/accesibilidad'

@Component({
  selector: 'app-accesibilidad-bar',
  templateUrl: './accesibilidad-bar.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AccesibilidadBar {
  // El estado vive en el servicio: en el teléfono el panel del encabezado usa
  // el mismo, así que contraste y tamaño no se pierden al cruzar el corte.
  private readonly accesibilidad = inject(Accesibilidad)
  protected readonly altoContraste = this.accesibilidad.altoContraste

  protected alternarContraste(): void {
    this.accesibilidad.alternarContraste()
  }

  protected cambiarTexto(delta: number): void {
    this.accesibilidad.cambiarTexto(delta)
  }
}
