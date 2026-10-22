import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  input,
  output,
  signal,
  viewChild,
  type AfterViewInit,
  type OnDestroy,
} from '@angular/core'
import { CIRCUITO_CONFIG } from '../mapa-circulacion.logica'

/**
 * Carrusel de una sola fila para las pestañas de "tipo de circuito": con 6
 * familias (y alguna más que se sume después) no caben todas a la vez en el
 * panel angosto -- en vez de apilarlas en varias filas (ocupa espacio
 * vertical) o recortarlas, se desplazan en horizontal. Los botones </> avanzan
 * por bloques; también se puede arrastrar/hacer scroll directamente.
 */
@Component({
  selector: 'app-tipo-tabs-carrusel',
  templateUrl: './tipo-tabs-carrusel.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TipoTabsCarrusel implements AfterViewInit, OnDestroy {
  readonly activo = input.required<string | null>()
  readonly elegir = output<string>()

  protected readonly tipos = Object.entries(CIRCUITO_CONFIG).map(([key, cfg]) => ({
    key,
    label: cfg.label,
    color: cfg.color,
  }))

  protected readonly puedeIzq = signal(false)
  protected readonly puedeDer = signal(false)

  private readonly scroller = viewChild.required<ElementRef<HTMLDivElement>>('scroller')
  private observador?: ResizeObserver
  private readonly alScroll = () => this.actualizarLimites()

  ngAfterViewInit(): void {
    const el = this.scroller().nativeElement
    this.actualizarLimites()
    el.addEventListener('scroll', this.alScroll, { passive: true })
    this.observador = new ResizeObserver(() => this.actualizarLimites())
    this.observador.observe(el)
  }

  ngOnDestroy(): void {
    this.scroller().nativeElement.removeEventListener('scroll', this.alScroll)
    this.observador?.disconnect()
  }

  private actualizarLimites(): void {
    const el = this.scroller().nativeElement
    this.puedeIzq.set(el.scrollLeft > 2)
    this.puedeDer.set(el.scrollLeft + el.clientWidth < el.scrollWidth - 2)
  }

  protected desplazar(signo: number): void {
    const el = this.scroller().nativeElement
    el.scrollBy({ left: signo * el.clientWidth * 0.7, behavior: 'smooth' })
  }
}
