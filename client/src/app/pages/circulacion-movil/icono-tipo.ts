import { ChangeDetectionStrategy, Component, input } from '@angular/core'

/**
 * Símbolo de cada familia de circuito: los mismos trazos del resumen del panel
 * izquierdo del mapa de escritorio, para que el teléfono hable el mismo idioma.
 */
@Component({
  selector: 'app-icono-tipo',
  host: { class: 'cm-icono', 'aria-hidden': 'true' },
  template: `
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.9"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      @switch (tipo()) {
        @case ('Circuito Patrimonio') {
          <path d="M3 9 12 4l9 5M4 10h16M6 20h12M7 10v10M12 10v10M17 10v10" />
        }
        @case ('Circuito Libro') {
          <path
            d="M12 6c-2.5-2-5.5-2.5-9-2v14c3.5-.5 6.5 0 9 2 2.5-2 5.5-2.5 9-2V4c-3.5-.5-6.5 0-9 2ZM12 6v14"
          />
        }
        @case ('Circuito Sonoro') {
          <path d="M9 18V6l10-2v12M9 9l10-2" />
          <circle cx="6" cy="18" r="3" />
          <circle cx="16" cy="16" r="3" />
        }
        @case ('Circuito Escénico') {
          <path d="M3 4h18M5 4v13l4-3 3 3 3-3 4 3V4M3 20h18" />
        }
        @case ('Nodos Mercados') {
          <path d="M3 10 5 4h14l2 6M3 10h18M5 10v10h14V10M9 20v-6h6v6" />
        }
        @case ('Nodos BICN') {
          <circle cx="12" cy="4" r="2" />
          <circle cx="5" cy="18" r="2" />
          <circle cx="19" cy="18" r="2" />
          <path d="m11 6-5 10m7-10 5 10M7 18h10" />
        }
        @default {
          <path d="M3 6 9 3l6 3 6-3v15l-6 3-6-3-6 3V6ZM9 3v15M15 6v15" />
        }
      }
    </svg>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class IconoTipo {
  readonly tipo = input<string | null>(null)
}
