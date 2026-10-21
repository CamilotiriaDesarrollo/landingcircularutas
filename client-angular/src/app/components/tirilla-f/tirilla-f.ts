import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  NgZone,
  OnDestroy,
  computed,
  effect,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core'
import { DomSanitizer } from '@angular/platform-browser'
import type { SafeHtml } from '@angular/platform-browser'
import type { SistemaDemo } from '@/data/sistemasDemo'

// ─── CONFIG — ajustar aquí ───────────────────────────────────
const FIXED_COUNT = 4 // logos en la sección fija (izquierda)
const MAX_SCALE = 1.9 // escala pico del dock magnético
const INFLUENCE = 100 // radio de influencia en px
const CAROUSEL_SPEED = 0.3 // px por fotograma (~18 px/s a 60 fps)
// ─────────────────────────────────────────────────────────────

const stripXmlDecl = (svg: string) => svg.replace(/^<\?xml[^?]*\?>\s*/i, '')

/** Vista de un sistema con su SVG ya saneado (referencia estable). */
interface ItemTirilla {
  id: string
  sigla: string
  descripcion: string
  svg: SafeHtml | null
}

@Component({
  selector: 'app-tirilla-f',
  templateUrl: './tirilla-f.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TirillaF implements OnDestroy {
  readonly sistemas = input.required<SistemaDemo[]>()
  readonly dark = input(false)
  readonly staticMode = input(false)
  readonly labelFixed = input('Explora la cultura')
  readonly labelCarousel = input('')

  private readonly sanitizer = inject(DomSanitizer)
  private readonly ngZone = inject(NgZone)

  private readonly refFijos = viewChild<ElementRef<HTMLDivElement>>('fijos')
  private readonly refCarrusel = viewChild<ElementRef<HTMLDivElement>>('carrusel')

  /** SVG saneados en caché: el binding [innerHTML] compara por referencia. */
  private readonly cacheSvg = new Map<string, SafeHtml>()

  protected readonly sistemasFijos = computed<ItemTirilla[]>(() =>
    this.sistemas()
      .slice(0, FIXED_COUNT)
      .map(s => this.aItem(s))
  )

  private readonly sistemasCarrusel = computed<ItemTirilla[]>(() =>
    this.sistemas()
      .slice(FIXED_COUNT)
      .map(s => this.aItem(s))
  )

  protected readonly itemsCarrusel = computed<ItemTirilla[]>(() => {
    const carrusel = this.sistemasCarrusel()
    return this.staticMode() ? carrusel : [...carrusel, ...carrusel, ...carrusel]
  })

  protected readonly claseRaiz = computed(
    () =>
      `tirilla-f${this.dark() ? ' tirilla-f--dark' : ''}${this.staticMode() ? ' tirilla-f--static' : ''}`
  )

  private readonly escalas = signal<number[]>([])
  private readonly dentro = signal(false)

  protected readonly indiceActivo = computed(() => {
    const escalas = this.escalas()
    const maxEscala = Math.max(...escalas)
    return this.dentro() && maxEscala > 1.05 ? escalas.indexOf(maxEscala) : -1
  })

  // ── estado del auto-scroll (fuera de la detección de cambios) ──
  private pos = 0
  private pausado = false
  private raf = 0
  private temporizadorReanudar: ReturnType<typeof setTimeout> | undefined
  private limpiarCarrusel: (() => void) | null = null

  constructor() {
    // Equivalente al useEffect([staticMode]) del original: monta el bucle de
    // rAF y los listeners de pausa, y los desmonta al cambiar o al destruir.
    effect(onCleanup => {
      if (this.staticMode()) return
      const el = this.refCarrusel()?.nativeElement
      if (!el) return
      const limpiar = this.ngZone.runOutsideAngular(() => this.conectarCarrusel(el))
      this.limpiarCarrusel = limpiar
      onCleanup(() => {
        limpiar()
        this.limpiarCarrusel = null
      })
    })
  }

  ngOnDestroy(): void {
    this.limpiarCarrusel?.()
    this.limpiarCarrusel = null
  }

  // ── dock magnético ─────────────────────────────────────────
  protected alMoverMouse(e: MouseEvent): void {
    const fijos = this.refFijos()?.nativeElement
    if (!fijos) return
    const items = fijos.querySelectorAll<HTMLElement>('.tirilla-f__logo-wrap')
    const siguiente = Array.from(items).map(el => {
      const r = el.getBoundingClientRect()
      const dist = Math.hypot(
        e.clientX - (r.left + r.width / 2),
        e.clientY - (r.top + r.height / 2)
      )
      if (dist > INFLUENCE) return 1
      return 1 + (MAX_SCALE - 1) * Math.pow(1 - dist / INFLUENCE, 1.8)
    })
    this.escalas.set(siguiente)
  }

  protected alEntrarMouse(): void {
    this.dentro.set(true)
  }

  protected alSalirMouse(): void {
    this.dentro.set(false)
    this.escalas.update(prev => prev.map(() => 1))
  }

  protected escalaEn(i: number): number {
    return this.escalas()[i] ?? 1
  }

  protected zEn(i: number): number {
    return Math.round(this.escalaEn(i) * 10)
  }

  /** '--active' o '' — se concatena al nombre de clase, igual que en React. */
  protected sufijoActivo(i: number): string {
    return this.indiceActivo() === i ? '--active' : ''
  }

  // ── carrusel ───────────────────────────────────────────────
  protected desplazar(dir: 1 | -1): void {
    const el = this.refCarrusel()?.nativeElement
    if (!el) return
    if (this.staticMode()) {
      el.scrollLeft += dir * 200
    } else {
      const tercio = el.scrollWidth / 3
      this.pos = (((this.pos + dir * 200) % tercio) + tercio) % tercio
      el.scrollLeft = this.pos
    }
  }

  /** Auto-scroll infinito + pausa en hover y en touch. Devuelve su limpieza. */
  private conectarCarrusel(el: HTMLDivElement): () => void {
    const tick = () => {
      if (!this.pausado) {
        this.pos += CAROUSEL_SPEED
        const tercio = el.scrollWidth / 3
        if (tercio > 0 && this.pos >= tercio) this.pos -= tercio
        el.scrollLeft = this.pos
      }
      this.raf = requestAnimationFrame(tick)
    }

    const pausar = () => {
      this.pausado = true
    }
    const reanudar = () => {
      this.pausado = false
    }
    const tocarInicio = () => {
      this.pausado = true
      clearTimeout(this.temporizadorReanudar)
    }
    const tocarFin = () => {
      this.temporizadorReanudar = setTimeout(() => {
        this.pausado = false
      }, 1500)
    }

    el.addEventListener('mouseenter', pausar)
    el.addEventListener('mouseleave', reanudar)
    el.addEventListener('touchstart', tocarInicio, { passive: true })
    el.addEventListener('touchend', tocarFin)
    this.raf = requestAnimationFrame(tick)

    return () => {
      cancelAnimationFrame(this.raf)
      clearTimeout(this.temporizadorReanudar)
      el.removeEventListener('mouseenter', pausar)
      el.removeEventListener('mouseleave', reanudar)
      el.removeEventListener('touchstart', tocarInicio)
      el.removeEventListener('touchend', tocarFin)
    }
  }

  private aItem(s: SistemaDemo): ItemTirilla {
    return {
      id: s.id,
      sigla: s.sigla,
      descripcion: s.descripcion,
      svg: this.svgSeguro(s.svgRaw),
    }
  }

  private svgSeguro(svgRaw: string | undefined): SafeHtml | null {
    if (!svgRaw) return null
    let seguro = this.cacheSvg.get(svgRaw)
    if (!seguro) {
      // Angular borra el <svg> al sanitizar; se marca como confiable porque
      // los logos son activos propios, igual que el dangerouslySetInnerHTML
      // del original.
      seguro = this.sanitizer.bypassSecurityTrustHtml(stripXmlDecl(svgRaw))
      this.cacheSvg.set(svgRaw, seguro)
    }
    return seguro
  }
}
