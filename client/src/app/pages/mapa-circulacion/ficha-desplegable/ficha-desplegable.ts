import { ChangeDetectionStrategy, Component, input, output } from '@angular/core'

/**
 * Sección plegable de la ficha (bibliotecas, ruta): cabecera con título +
 * chevron, cuerpo que se monta/desmonta al abrir para no pagar su costo
 * (listas largas) mientras está cerrada.
 *
 * El cuerpo va en un `@if` alrededor del `<ng-content>`, así que el DOM se
 * crea y se destruye igual que en React. (Angular instancia el contenido
 * proyectado con la vista del padre; aquí es markup plano, no componentes,
 * así que el costo real es el mismo.)
 */
@Component({
  selector: 'app-ficha-desplegable',
  templateUrl: './ficha-desplegable.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FichaDesplegable {
  readonly titulo = input.required<string>()
  readonly abierto = input.required<boolean>()
  /** Cabecera que además es una selección (la región elegida): se pinta del color del tipo. */
  readonly seleccionada = input(false)
  readonly ayuda = input<string | undefined>(undefined)
  readonly alternar = output<void>()
}
