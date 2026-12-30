import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core'
import { REDES_SOCIALES } from '@/data/redesSociales'
import { Pantalla } from '@/services/pantalla'
import { MENU_MOVIL, Navegacion, type DestinoMenu } from '@/services/navegacion'
import { Accesibilidad } from '@/services/accesibilidad'

type PanelMovil = 'menu' | 'accesibilidad'

@Component({
  selector: 'app-header-mincultura',
  templateUrl: './header-mincultura.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown.escape)': 'cerrarConTeclado()' },
})
export class HeaderMincultura {
  protected readonly redes = REDES_SOCIALES

  // ── Teléfono: menú y herramientas de accesibilidad en el encabezado ──
  // Nada de esto se pinta en escritorio (todo va bajo @if (esMovil())).
  protected readonly esMovil = inject(Pantalla).esMovil
  private readonly navegacion = inject(Navegacion)
  protected readonly accesibilidad = inject(Accesibilidad)
  protected readonly menu = MENU_MOVIL
  protected readonly panel = signal<PanelMovil | null>(null)
  private readonly botonMenu = viewChild<ElementRef<HTMLButtonElement>>('botonMenu')
  private readonly botonAcc = viewChild<ElementRef<HTMLButtonElement>>('botonAcc')
  private readonly panelEl = viewChild<ElementRef<HTMLElement>>('panelMovil')

  constructor() {
    // Si la ventana pasa a escritorio con un panel abierto, se cierra.
    effect(() => {
      if (!this.esMovil()) this.panel.set(null)
    })
    // Al abrir un panel, el foco entra en él (primer control).
    effect(() => {
      if (!this.panel()) return
      requestAnimationFrame(() =>
        this.panelEl()?.nativeElement.querySelector<HTMLElement>('button, a')?.focus()
      )
    })
  }

  protected irAlInicio(): void {
    this.panel.set(null)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  protected alternarPanel(cual: PanelMovil): void {
    this.panel.update(actual => (actual === cual ? null : cual))
  }

  protected cerrarPanel(): void {
    this.panel.set(null)
  }

  protected irA(destino: DestinoMenu): void {
    this.panel.set(null)
    this.navegacion.irA(destino)
  }

  protected cerrarConTeclado(): void {
    const abierto = this.panel()
    if (!abierto) return
    this.panel.set(null)
    const boton = abierto === 'menu' ? this.botonMenu() : this.botonAcc()
    boton?.nativeElement.focus()
  }
}
