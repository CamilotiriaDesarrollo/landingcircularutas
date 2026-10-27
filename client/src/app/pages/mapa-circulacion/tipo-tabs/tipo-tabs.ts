import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  input,
  output,
  signal,
  viewChild,
  viewChildren,
  type AfterViewInit,
  type OnChanges,
  type OnDestroy,
} from '@angular/core'
import { CIRCUITO_CONFIG } from '../mapa-circulacion.logica'

@Component({
  selector: 'app-tipo-tabs',
  templateUrl: './tipo-tabs.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TipoTabs implements AfterViewInit, OnChanges, OnDestroy {
  readonly activo = input.required<string | null>()
  readonly elegir = output<string | null>()

  protected readonly tipos = Object.entries(CIRCUITO_CONFIG).map(([key, cfg]) => ({
    key,
    label: cfg.label,
    color: cfg.color,
  }))

  protected readonly puedeIzq = signal(false)
  protected readonly puedeDer = signal(false)
  protected readonly anchoProgreso = signal(100)
  protected readonly inicioProgreso = signal(0)
  protected readonly inicioActivo = signal(0)
  protected readonly anchoActivo = signal(0)

  private readonly scroller = viewChild.required<ElementRef<HTMLDivElement>>('scroller')
  private readonly tabs = viewChildren<ElementRef<HTMLButtonElement>>('tab')
  private observador?: ResizeObserver
  private listo = false
  private readonly alScroll = () => this.actualizarCarrusel()

  ngAfterViewInit(): void {
    this.listo = true
    const el = this.scroller().nativeElement
    el.addEventListener('scroll', this.alScroll, { passive: true })
    this.observador = new ResizeObserver(() => this.actualizarCarrusel())
    this.observador.observe(el)
    this.actualizarCarrusel()
  }

  ngOnDestroy(): void {
    this.listo = false
    this.scroller().nativeElement.removeEventListener('scroll', this.alScroll)
    this.observador?.disconnect()
  }

  ngOnChanges(): void {
    if (this.listo) requestAnimationFrame(() => this.listo && this.actualizarCarrusel())
  }

  protected elegirTab(indice: number): void {
    const tab = this.tipos[indice]
    if (!tab) return
    this.elegir.emit(this.activo() === tab.key ? null : tab.key)
    this.centrarTab(indice)
    requestAnimationFrame(() => this.actualizarCarrusel())
  }

  protected desplazar(signo: number): void {
    const el = this.scroller().nativeElement
    const anchoFicha = this.tabs()[0]?.nativeElement.offsetWidth ?? 100
    el.scrollBy({ left: signo * (anchoFicha + 8) * 1.5, behavior: 'smooth' })
  }

  private centrarTab(indice: number): void {
    const el = this.scroller().nativeElement
    const tab = this.tabs()[indice]?.nativeElement
    if (!tab) return
    el.scrollTo({
      left: tab.offsetLeft - (el.clientWidth - tab.offsetWidth) / 2,
      behavior: 'smooth',
    })
  }

  private actualizarCarrusel(): void {
    const el = this.scroller().nativeElement
    const maximo = Math.max(0, el.scrollWidth - el.clientWidth)
    const ancho = el.scrollWidth > 0 ? Math.min(100, (el.clientWidth / el.scrollWidth) * 100) : 100
    this.puedeIzq.set(el.scrollLeft > 2)
    this.puedeDer.set(el.scrollLeft < maximo - 2)
    this.anchoProgreso.set(ancho)
    this.inicioProgreso.set(maximo ? (el.scrollLeft / maximo) * (100 - ancho) : 0)

    const indiceActivo = this.tipos.findIndex(t => t.key === this.activo())
    const tabActivo = this.tabs()[indiceActivo]?.nativeElement
    const contenedor = el.parentElement
    if (tabActivo && contenedor) {
      const ficha = tabActivo.getBoundingClientRect()
      const marco = contenedor.getBoundingClientRect()
      this.inicioActivo.set(ficha.left - marco.left)
      this.anchoActivo.set(ficha.width)
    } else {
      this.anchoActivo.set(0)
    }
  }

  protected alPresionarTecla(evento: KeyboardEvent, indice: number): void {
    let siguiente: number
    switch (evento.key) {
      case 'ArrowRight':
        siguiente = (indice + 1) % this.tipos.length
        break
      case 'ArrowLeft':
        siguiente = (indice - 1 + this.tipos.length) % this.tipos.length
        break
      case 'Home':
        siguiente = 0
        break
      case 'End':
        siguiente = this.tipos.length - 1
        break
      default:
        return
    }

    evento.preventDefault()
    this.elegirTab(siguiente)
    this.tabs()[siguiente]?.nativeElement.focus()
  }
}
