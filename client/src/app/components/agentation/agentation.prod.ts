import { ChangeDetectionStrategy, Component } from '@angular/core'

/**
 * Reemplazo de `agentation.ts` en el build de producción (ver
 * `fileReplacements` en angular.json). No hace nada y, sobre todo, no importa
 * React.
 *
 * El componente real monta el panel de anotaciones, que es de React. Con solo
 * el `import()` dinámico detrás de `isDevMode()` el panel nunca se carga en
 * producción, pero React y Agentation SÍ se emitían igualmente como chunks:
 * 678 kB de artefacto que nadie va a pedir jamás. Con este reemplazo el build
 * de producción ni siquiera los ve.
 */
@Component({
  selector: 'app-agentation',
  template: '',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Agentation {}
