import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  effect,
  inject,
  input,
  output,
  viewChild,
} from '@angular/core'

let siguienteId = 0

/**
 * Hoja que sube desde el borde inferior (teléfono): filtros de la Agenda y de
 * la Ventana Internacional, y la ficha de una convocatoria. Es un diálogo
 * modal: el foco entra al abrir, no sale con Tab, se cierra con Escape, con el
 * fondo o con el botón, y al cerrar vuelve al control que la abrió.
 */
@Component({
  selector: 'app-hoja-inferior',
  template: `
    @if (abierta()) {
      <div class="hoja__fondo" aria-hidden="true" (click)="cerrar.emit()"></div>
      <section
        #panel
        class="hoja"
        role="dialog"
        aria-modal="true"
        [attr.aria-labelledby]="idTitulo"
        tabindex="-1"
        (keydown)="alTeclear($event)"
      >
        <header class="hoja__cabecera">
          <span class="hoja__asa" aria-hidden="true"></span>
          <h2 class="hoja__titulo" [id]="idTitulo">{{ titulo() }}</h2>
          <button type="button" class="hoja__cerrar" aria-label="Cerrar" (click)="cerrar.emit()">
            <svg
              viewBox="0 0 24 24"
              width="20"
              height="20"
              fill="none"
              stroke="currentColor"
              stroke-width="2.4"
              stroke-linecap="round"
              aria-hidden="true"
            >
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        </header>
        <div class="hoja__cuerpo">
          <ng-content />
        </div>
        <footer class="hoja__pie">
          <ng-content select="[hojaPie]" />
        </footer>
      </section>
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HojaInferior {
  readonly abierta = input(false)
  readonly titulo = input('')
  readonly cerrar = output<void>()

  protected readonly idTitulo = `hoja-titulo-${++siguienteId}`
  private readonly panel = viewChild<ElementRef<HTMLElement>>('panel')
  private anterior: HTMLElement | null = null

  constructor() {
    // Si la vista que la contiene desaparece con la hoja abierta.
    inject(DestroyRef).onDestroy(() => document.documentElement.classList.remove('hoja-abierta'))
    effect(() => {
      const abierta = this.abierta()
      if (abierta) {
        this.anterior = document.activeElement as HTMLElement | null
        // Sin desplazamiento de la página detrás de la hoja.
        document.documentElement.classList.add('hoja-abierta')
        requestAnimationFrame(() => this.panel()?.nativeElement.focus())
      } else if (this.anterior) {
        document.documentElement.classList.remove('hoja-abierta')
        const volver = this.anterior
        this.anterior = null
        requestAnimationFrame(() => volver.focus({ preventScroll: true }))
      }
    })
  }

  protected alTeclear(evento: KeyboardEvent): void {
    if (evento.key === 'Escape') {
      evento.stopPropagation()
      this.cerrar.emit()
      return
    }
    if (evento.key !== 'Tab') return
    const panel = this.panel()?.nativeElement
    if (!panel) return
    const enfocables = [
      ...panel.querySelectorAll<HTMLElement>(
        'button:not([disabled]), a[href], select:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])'
      ),
    ]
    if (!enfocables.length) return
    const primero = enfocables[0]
    const ultimo = enfocables[enfocables.length - 1]
    if (
      evento.shiftKey &&
      (document.activeElement === primero || document.activeElement === panel)
    ) {
      evento.preventDefault()
      ultimo.focus()
    } else if (!evento.shiftKey && document.activeElement === ultimo) {
      evento.preventDefault()
      primero.focus()
    }
  }
}
